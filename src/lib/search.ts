import { getCached, setCached } from "./cache";
import { isAiConfigured } from "./ai";
import { findCompanyDomain } from "./domain";
import { searchRegistry } from "./registry";
import { scanWebsite } from "./site";
import {
  buildSearchLinks,
  fillGuessedEmails,
  genericFromEmails,
  inferPattern,
  hunterEmailsToContacts,
  linkedinUrl,
  mergeContacts,
  mergeGeneric,
  profileSearchUrl,
  prospectToContact,
  twitterUrl,
} from "./contacts";
import { AppError, isQuotaError } from "./errors";
import {
  hunterAccount,
  hunterCompany,
  hunterDomainFinder,
  hunterDomainSearch,
  hunterEmailFinder,
  hunterEmailVerifier,
  hunterPeopleFind,
  isHunterConfigured,
} from "./hunter";
import {
  isSnovConfigured,
  snovCompanyInfo,
  snovDomainByName,
  snovEmailByName,
  snovGenericContacts,
  snovProspectEmails,
  snovProspects,
} from "./snov";
import type {
  AccountStatus,
  CompanyInfo,
  Contact,
  ContactSearchResponse,
  EmailFinderResult,
  EmailVerifierResult,
  EnrichResult,
  GenericEmail,
  Provider,
  ProspectEmailResult,
} from "./types";
import { asRecord, firstString, normalizeDomain, parseCompanyInput, toNumber } from "./util";

export const DEPARTMENTS = [
  "hr",
  "all",
  "executive",
  "management",
  "it",
  "sales",
  "marketing",
  "communication",
  "finance",
  "operations",
  "support",
] as const;

export type Department = (typeof DEPARTMENTS)[number];

export function isDepartment(value: string): value is Department {
  return (DEPARTMENTS as readonly string[]).includes(value);
}

function emptyCompany(name: string | null, domain: string | null): CompanyInfo {
  return {
    name,
    domain,
    website: domain ? `https://${domain}` : null,
    pattern: null,
    pattern_source: null,
    legal_name: null,
    siren: null,
    address: null,
    registry_url: null,
    careers_url: null,
    description: null,
    industry: null,
    size: null,
    location: null,
    phones: [],
    linkedin_url: null,
  };
}

function setDomain(company: CompanyInfo, domain: string | null) {
  const clean = domain ? normalizeDomain(domain) : null;
  if (!clean) return;
  company.domain = clean;
  company.website ??= `https://${clean}`;
}

function addPhones(company: CompanyInfo, ...values: unknown[]) {
  const phones = new Set(company.phones);
  for (const value of values) {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      if (typeof item === "string" && item.trim()) phones.add(item.trim());
    }
  }
  company.phones = [...phones].slice(0, 5);
}

function applyDomainSearchInfo(company: CompanyInfo, body: unknown) {
  const data = asRecord(asRecord(body)?.data) ?? {};
  company.name = firstString(data.organization) ?? company.name;
  setDomain(company, firstString(data.domain));
  const pattern = firstString(data.pattern);
  if (pattern) {
    company.pattern = pattern;
    company.pattern_source = "hunter";
  }
}

function applyCompanyEnrichment(company: CompanyInfo, body: unknown) {
  const data = asRecord(asRecord(body)?.data) ?? {};
  const site = asRecord(data.site);
  const linkedin = asRecord(data.linkedin);
  const category = asRecord(data.category);
  const metrics = asRecord(data.metrics);
  const geo = asRecord(data.geo);

  company.name = company.name ?? firstString(data.name);
  company.description = firstString(data.description) ?? company.description;
  company.industry = firstString(category?.industry, category?.sector) ?? company.industry;
  const employees = firstString(metrics?.employees) ?? toNumber(metrics?.employees)?.toString() ?? null;
  company.size = employees ? `${employees} salariés` : company.size;
  company.location =
    firstString(data.location) ??
    ([firstString(geo?.city), firstString(geo?.country)].filter(Boolean).join(", ") || company.location);
  const handle = firstString(linkedin?.handle);
  if (handle) {
    company.linkedin_url = linkedinUrl(handle.includes("/") ? handle : `company/${handle}`);
  }
  addPhones(company, data.phone, site?.phoneNumbers);
}

function relevantCount(contacts: Contact[], department: string) {
  if (department !== "hr") return contacts.filter((contact) => contact.email).length;
  return contacts.filter((contact) => contact.role === "recruiter" || contact.role === "hr").length;
}

function failureMessage(errors: unknown[]) {
  if (errors.length > 0 && errors.every(isQuotaError)) {
    return new AppError(
      "Les crédits des services de recherche sont épuisés pour cette période. Réessaie plus tard.",
      429,
      "quota",
    );
  }
  const appError = errors.find((error): error is AppError => error instanceof AppError);
  return appError ?? new AppError("Recherche impossible pour le moment.", 502, "upstream");
}

/**
 * Recherche des contacts d'une entreprise.
 * Ordre pensé pour les crédits :
 * 1. domaine à partir du nom (gratuit chez Hunter) ;
 * 2. Hunter, service demandé (1 recherche) ;
 * 3. Hunter, tous services si rien n'est trouvé ou si recherche approfondie ;
 * 4. fiche entreprise Hunter (standard, LinkedIn ; ~0,2 crédit) ;
 * 5. Snov si Hunter manque, échoue, trouve moins de 3 contacts utiles,
 *    ou si recherche approfondie : profils LinkedIn, adresses génériques, standard.
 */
export async function searchContacts(
  query: string,
  department: Department,
  deep: boolean,
): Promise<ContactSearchResponse> {
  const hunterOn = isHunterConfigured();
  const snovOn = isSnovConfigured();

  const input = parseCompanyInput(query);
  if (!input.domain && !input.name) {
    throw new AppError("Entre une entreprise ou son site.", 400, "bad_input");
  }

  const cacheKey = `contacts|${input.domain ?? input.name?.toLowerCase()}|${department}|${deep}`;
  const cached = getCached<ContactSearchResponse>(cacheKey);
  if (cached) return { ...cached, cached: true };

  const company = emptyCompany(input.name, input.domain);
  const notes: string[] = [];
  const providers = new Set<Provider>();
  const errors: unknown[] = [];
  const contactLists: Contact[][] = [];
  const genericLists: GenericEmail[][] = [];
  let hunterCredits: number | null = null;
  const hunterDepartment = department === "all" ? "" : department;

  if (!company.domain && company.name && hunterOn) {
    const found = await hunterDomainFinder(company.name);
    if (found) {
      setDomain(company, found.domain);
      company.name = found.name ?? company.name;
    }
  }

  // Sans Hunter (ou s'il ne trouve pas) : site officiel via Wikidata, ou nom.fr / nom.com vérifié.
  if (!company.domain && company.name) {
    setDomain(company, await findCompanyDomain(company.name).catch(() => null));
  }

  // Sources gratuites lancées en parallèle des bases payantes.
  const siteTask = company.domain
    ? scanWebsite(company.domain, company.name).catch((error) => {
        console.error("[relio] Lecture du site", error);
        return null;
      })
    : Promise.resolve(null);
  // Le SIREN des mentions légales donne une correspondance exacte dans l'annuaire.
  const registryTask = siteTask
    .then((site) => searchRegistry(company.name ?? company.domain?.split(".")[0] ?? "", company.name, site?.siren))
    .catch(() => null);

  let hunterWorked = false;
  if (hunterOn) {
    try {
      const first = await hunterDomainSearch({
        domain: company.domain,
        company: company.name,
        department: hunterDepartment,
      });
      hunterCredits = first.creditsUsed;
      applyDomainSearchInfo(company, first.body);
      const parsed = hunterEmailsToContacts(first.body, company.name ?? company.domain);
      contactLists.push(parsed.contacts);
      genericLists.push(parsed.generic);
      hunterWorked = true;
      providers.add("hunter");

      const needsWider = hunterDepartment && company.domain && (deep || relevantCount(parsed.contacts, department) === 0);
      if (needsWider) {
        const wider = await hunterDomainSearch({ domain: company.domain });
        hunterCredits += wider.creditsUsed;
        const extra = hunterEmailsToContacts(wider.body, company.name ?? company.domain);
        contactLists.push(extra.contacts);
        genericLists.push(extra.generic);
      }

      if (company.domain) {
        try {
          const enrichment = await hunterCompany(company.domain);
          hunterCredits += enrichment.creditsUsed;
          applyCompanyEnrichment(company, enrichment.body);
        } catch (error) {
          if (!(error instanceof AppError && error.code === "not_found")) errors.push(error);
        }
      }
    } catch (error) {
      if (error instanceof AppError && error.code === "claimed") throw error;
      errors.push(error);
      notes.push(
        isQuotaError(error)
          ? "Crédits Hunter épuisés : la recherche continue avec Snov.io si possible."
          : "Hunter.io n'a pas pu répondre entièrement.",
      );
    }
  }

  const soFar = mergeContacts(contactLists);
  const needsSnov = snovOn && (!hunterWorked || deep || relevantCount(soFar, department) < 3);

  if (needsSnov) {
    if (!company.domain && company.name) {
      try {
        const domain = await snovDomainByName(company.name);
        setDomain(company, domain);
      } catch (error) {
        errors.push(error);
      }
    }

    if (!company.domain) {
      notes.push("Indique le site de l'entreprise (ex. capgemini.com) pour élargir la recherche.");
    } else {
      const domain = company.domain;
      const genericSoFar = genericLists.flat().length;
      const [prospects, generic, info] = await Promise.allSettled([
        snovProspects(domain, department === "all" ? "" : department),
        deep || genericSoFar === 0 ? snovGenericContacts(domain) : Promise.resolve([] as string[]),
        deep && company.phones.length === 0 ? snovCompanyInfo(domain) : Promise.resolve(null),
      ]);

      if (prospects.status === "fulfilled") {
        providers.add("snov");
        contactLists.push(
          prospects.value
            .filter((item) => item.first_name || item.last_name)
            .map((item) => prospectToContact(item, company)),
        );
      } else {
        errors.push(prospects.reason);
      }
      if (generic.status === "fulfilled") {
        genericLists.push(genericFromEmails(generic.value, "snov"));
      } else {
        errors.push(generic.reason);
      }
      if (info.status === "fulfilled" && info.value) {
        company.name ??= info.value.name;
        company.industry ??= info.value.industry;
        company.size ??= info.value.size ? `${info.value.size} salariés` : null;
        company.location ??= info.value.city;
        addPhones(company, info.value.phone);
      } else if (info.status === "rejected") {
        errors.push(info.reason);
      }

      if (prospects.status === "rejected" && isQuotaError(prospects.reason)) {
        notes.push("Crédits Snov.io épuisés pour cette période.");
      }
    }
  }

  const [site, registry] = await Promise.all([siteTask, registryTask]);

  if (site && site.pages.length > 0) {
    if (site.contacts.length > 0 || site.generic_emails.length > 0 || site.phones.length > 0) providers.add("site");
    contactLists.push(site.contacts);
    genericLists.push(site.generic_emails);
    addPhones(company, site.phones);
    company.linkedin_url ??= site.company_linkedin;
    company.careers_url ??= site.careers_url;
  } else if (company.domain) {
    notes.push("Le site de l'entreprise n'a pas pu être lu.");
  }

  if (registry) {
    providers.add("annuaire");
    company.legal_name = registry.legal_name;
    company.siren = registry.siren;
    company.address = registry.address;
    company.registry_url = registry.registry_url;
    company.size ??= registry.headcount;
    company.name ??= registry.legal_name;
    contactLists.push(registry.contacts);
  }

  let contacts = mergeContacts(contactLists);
  const genericEmails = mergeGeneric(genericLists);

  if (providers.size === 0 && contacts.length === 0 && genericEmails.length === 0) {
    if (errors.length > 0) throw failureMessage(errors);
    if (!company.domain) {
      throw new AppError(
        "Entreprise introuvable. Entre son site (ex. capgemini.com) pour lancer la recherche.",
        404,
        "not_found",
      );
    }
  }

  // Format des emails : Hunter, sinon déduit des emails trouvés, sinon le plus courant.
  if (!company.pattern && company.domain) {
    const deduced = inferPattern(contacts, company.domain);
    if (deduced) {
      company.pattern = deduced;
      company.pattern_source = "deduced";
    } else if (contacts.some((contact) => !contact.email && contact.first_name && contact.last_name)) {
      company.pattern = "{first}.{last}";
      company.pattern_source = "common";
    }
  }
  contacts = fillGuessedEmails(contacts, company);

  if (contacts.some((contact) => contact.email_origin === "guessed")) {
    notes.push(
      company.pattern_source === "common"
        ? "Les emails marqués « deviné » utilisent le format le plus courant (prenom.nom@). Vérifie-les avant d'écrire."
        : `Les emails marqués « deviné » suivent le format de l'entreprise (${company.pattern}@). Vérifie-les avant d'écrire.`,
    );
  }

  const result: ContactSearchResponse = {
    query,
    department,
    deep,
    company,
    contacts,
    generic_emails: genericEmails,
    links: buildSearchLinks(company, department),
    providers: [...providers],
    notes,
    hunter_credits_used: hunterCredits,
    cached: false,
  };

  if (contacts.length > 0 || genericEmails.length > 0) setCached(cacheKey, result);
  return result;
}

/** Email d'une personne, à partir de son nom + entreprise, ou de son profil LinkedIn. */
export async function findPerson(input: {
  first_name: string;
  last_name: string;
  company: string;
  linkedin: string;
}): Promise<EmailFinderResult> {
  const hunterOn = isHunterConfigured();
  const snovOn = isSnovConfigured();
  if (!hunterOn && !snovOn) {
    throw new AppError("Aucune source de recherche n'est configurée.", 503, "config");
  }

  const linkedin = input.linkedin ? linkedinUrl(input.linkedin) : null;
  if (input.linkedin && !linkedin) {
    throw new AppError("Ce lien LinkedIn n'est pas reconnu.", 400, "bad_input");
  }
  const parsed = parseCompanyInput(input.company);
  let domain = parsed.domain;
  const companyName = parsed.name;

  if (!domain && companyName && hunterOn) {
    domain = (await hunterDomainFinder(companyName))?.domain ?? null;
  }

  const fullName = [input.first_name, input.last_name].filter(Boolean).join(" ") || null;
  const base: EmailFinderResult = {
    email: null,
    score: null,
    first_name: input.first_name || null,
    last_name: input.last_name || null,
    position: null,
    company: companyName,
    domain,
    phone_number: null,
    linkedin_url: linkedin,
    twitter_url: null,
    verification_status: null,
    profile_search_url: profileSearchUrl(fullName, companyName ?? domain),
    source: "hunter",
  };

  let hunterError: unknown = null;
  if (hunterOn) {
    try {
      const { body } = await hunterEmailFinder({
        linkedin_handle: linkedin ?? undefined,
        domain: domain ?? undefined,
        company: domain ? undefined : (companyName ?? undefined),
        first_name: linkedin ? undefined : input.first_name,
        last_name: linkedin ? undefined : input.last_name,
      });
      const data = asRecord(asRecord(body)?.data) ?? {};
      const result: EmailFinderResult = {
        ...base,
        email: firstString(data.email),
        score: toNumber(data.score),
        first_name: firstString(data.first_name) ?? base.first_name,
        last_name: firstString(data.last_name) ?? base.last_name,
        position: firstString(data.position),
        company: firstString(data.company) ?? base.company,
        domain: firstString(data.domain) ?? base.domain,
        phone_number: firstString(data.phone_number),
        linkedin_url: linkedinUrl(data.linkedin_url) ?? base.linkedin_url,
        twitter_url: twitterUrl(data.twitter),
        verification_status: firstString(asRecord(data.verification)?.status),
      };
      const name = [result.first_name, result.last_name].filter(Boolean).join(" ") || null;
      result.profile_search_url = profileSearchUrl(name, result.company ?? result.domain);
      if (result.email) return result;
      Object.assign(base, result);
    } catch (error) {
      if (error instanceof AppError && (error.code === "claimed" || error.code === "bad_input")) throw error;
      hunterError = error;
    }
  }

  const domainForSnov = base.domain ?? domain;
  if (snovOn && domainForSnov && base.first_name && base.last_name) {
    const found = await snovEmailByName(base.first_name, base.last_name, domainForSnov);
    if (found) {
      return { ...base, email: found.email, verification_status: found.status, source: "snov" };
    }
    return { ...base, source: "snov" };
  }

  if (hunterError) throw hunterError;
  if (!domainForSnov && !linkedin) {
    throw new AppError("Entreprise introuvable. Indique son site (ex. capgemini.com).", 404, "not_found");
  }
  return base;
}

export async function verifyEmail(email: string): Promise<EmailVerifierResult> {
  if (!isHunterConfigured()) {
    throw new AppError("La vérification n'est pas disponible.", 503, "config");
  }
  const cacheKey = `verify|${email.toLowerCase()}`;
  const cached = getCached<EmailVerifierResult>(cacheKey);
  if (cached) return cached;

  const data = asRecord(asRecord(await hunterEmailVerifier(email))?.data) ?? {};
  const result: EmailVerifierResult = {
    email: firstString(data.email) ?? email,
    status: firstString(data.status),
    score: toNumber(data.score),
    disposable: data.disposable === true,
    webmail: data.webmail === true,
    accept_all: data.accept_all === true,
  };
  setCached(cacheKey, result);
  return result;
}

/** LinkedIn, téléphone et poste d'une personne dont on connaît l'email. */
export async function enrichEmail(email: string): Promise<EnrichResult> {
  if (!isHunterConfigured()) {
    throw new AppError("Le complément de profil n'est pas disponible.", 503, "config");
  }
  try {
    const { body } = await hunterPeopleFind(email);
    const data = asRecord(asRecord(body)?.data) ?? {};
    const name = asRecord(data.name);
    const employment = asRecord(data.employment);
    const geo = asRecord(data.geo);
    return {
      email,
      full_name: firstString(name?.fullName),
      position: firstString(employment?.title),
      company: firstString(employment?.name),
      location:
        firstString(data.location) ??
        ([firstString(geo?.city), firstString(geo?.country)].filter(Boolean).join(", ") || null),
      phone: firstString(data.phone),
      linkedin_url: linkedinUrl(asRecord(data.linkedin)?.handle),
      twitter_url: twitterUrl(asRecord(data.twitter)?.handle),
    };
  } catch (error) {
    if (error instanceof AppError && error.code === "not_found") {
      throw new AppError("Aucun profil public trouvé pour cet email.", 404, "not_found");
    }
    throw error;
  }
}

export async function prospectEmails(hash: string): Promise<ProspectEmailResult> {
  if (!isSnovConfigured()) {
    throw new AppError("Snov.io n'est pas configuré.", 503, "config");
  }
  return { emails: await snovProspectEmails(hash) };
}

function remainingFrom(block: unknown): number | null {
  return toNumber(asRecord(block)?.remaining);
}

export async function getAccountStatus(): Promise<AccountStatus> {
  const status: AccountStatus = {
    ai: { configured: isAiConfigured() },
    hunter: {
      configured: isHunterConfigured(),
      plan_name: null,
      searches_remaining: null,
      verifications_remaining: null,
      credits_remaining: null,
      reset_date: null,
    },
    snov: { configured: isSnovConfigured() },
  };

  if (!status.hunter.configured) return status;

  try {
    const data = asRecord(asRecord(await hunterAccount())?.data) ?? {};
    const requests = asRecord(data.requests) ?? {};
    status.hunter.plan_name = firstString(data.plan_name);
    status.hunter.reset_date = firstString(data.reset_date);
    status.hunter.searches_remaining = remainingFrom(requests.searches);
    status.hunter.verifications_remaining = remainingFrom(requests.verifications);
    status.hunter.credits_remaining = remainingFrom(requests.credits);
  } catch {
    // compteur partiel si Hunter ne répond pas
  }

  return status;
}

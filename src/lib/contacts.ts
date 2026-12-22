import type {
  CompanyInfo,
  Contact,
  ContactRole,
  GenericEmail,
  Provider,
  SearchLink,
} from "./types";
import { asRecord, firstString, slugName, toNumber } from "./util";

const RECRUITER_PATTERN =
  /recrut|talent acqui|talent partner|talent manager|sourc(?:ing|eur|euse|er)|recruiting|headhunt|campus|relations? (?:écoles|ecoles|universit)|employer brand|marque employeur|chasseu/i;
const HR_PATTERN =
  /\b(?:rh|drh|rrh|hr|hrbp|hris)\b|ressources humaines|human resources|people (?:partner|manager|officer|ops|operations|lead)|chief people|head of people|talent|gestion des carri|carrières|personnel/i;
const MANAGER_PATTERN =
  /\b(?:ceo|cto|coo|cfo|cmo|dg|pdg|vp)\b|founder|fondat|co-?fond|directeur|directrice|director|head of|gérant|gerant|président|president|managing|manager|responsable|chief|lead\b|owner/i;
const HR_GENERIC_PATTERN =
  /^(?:rh|drh|hr|jobs?|careers?|carrieres?|recrutement|recruitment|recruiting|recrute|emploi|candidat(?:ure)?s?|talents?|people|stage|stages|internship|alternance)[._-]?[a-z]*@/i;

export function classifyRole(input: {
  position: string | null;
  department: string | null;
  seniority: string | null;
  decision_maker: boolean;
}): ContactRole {
  const text = `${input.position ?? ""}`;
  if (RECRUITER_PATTERN.test(text)) return "recruiter";
  if (input.department === "hr" || HR_PATTERN.test(text)) return "hr";
  if (
    input.decision_maker ||
    input.seniority === "executive" ||
    input.department === "executive" ||
    input.department === "management" ||
    MANAGER_PATTERN.test(text)
  ) {
    return "manager";
  }
  return "other";
}

/** N'accepte que des liens https vers linkedin.com : rien d'exécutable dans un href. */
export function linkedinUrl(value: unknown): string | null {
  const raw = firstString(value);
  if (!raw) return null;
  const url = raw.replace(/^http:\/\//i, "https://");
  if (/^https:\/\/([a-z]{2,3}\.|www\.)?linkedin\.com\/[^\s"'<>]+$/i.test(url)) return url;
  const path = raw.replace(/^\/+/, "");
  if (/^(in|company|pub)\/[\w%.\-]+\/?$/i.test(path)) return `https://www.linkedin.com/${path}`;
  if (/^[\w%.\-]{3,100}$/.test(path)) return `https://www.linkedin.com/in/${path}`;
  return null;
}

export function twitterUrl(value: unknown): string | null {
  const raw = firstString(value)?.replace(/^@/, "");
  if (!raw) return null;
  if (/^https:\/\/(www\.)?(twitter|x)\.com\/\w{1,15}\/?$/i.test(raw)) return raw;
  return /^\w{1,15}$/.test(raw) ? `https://x.com/${raw}` : null;
}

function google(query: string) {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

function linkedinPeopleSearch(keywords: string) {
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}`;
}

export function profileSearchUrl(fullName: string | null, company: string | null) {
  if (!fullName) return null;
  return google(`"${fullName}"${company ? ` "${company}"` : ""} site:linkedin.com/in`);
}

/**
 * Applique le format d'email de l'entreprise donné par Hunter ("{first}.{last}")
 * à un nom. Le résultat est une supposition, à vérifier avant envoi.
 */
export function guessEmail(
  pattern: string | null,
  domain: string | null,
  firstName: string | null,
  lastName: string | null,
) {
  if (!pattern || !domain || !firstName || !lastName) return null;
  const first = slugName(firstName);
  const last = slugName(lastName);
  if (!first || !last) return null;
  const local = pattern
    .replace(/\{first\}/g, first)
    .replace(/\{last\}/g, last)
    .replace(/\{f\}/g, first[0] ?? "")
    .replace(/\{l\}/g, last[0] ?? "");
  if (/[{}]/.test(local) || !/^[a-z0-9._-]+$/.test(local)) return null;
  return `${local}@${domain}`;
}

function contactId(email: string | null, first: string | null, last: string | null) {
  if (email) return email.toLowerCase();
  return `name:${slugName(first ?? "")}.${slugName(last ?? "")}`;
}

/** Formats d'email testés pour déduire celui d'une entreprise. */
const PATTERNS = [
  "{first}.{last}",
  "{f}{last}",
  "{first}{last}",
  "{f}.{last}",
  "{first}_{last}",
  "{first}-{last}",
  "{last}.{first}",
  "{last}{f}",
  "{first}",
  "{last}",
];

/** Retrouve le format à partir d'emails dont on connaît le nom (au moins 1 exemple). */
export function inferPattern(contacts: Contact[], domain: string | null) {
  if (!domain) return null;
  const votes = new Map<string, number>();
  for (const contact of contacts) {
    if (!contact.email || contact.email_origin !== "found") continue;
    if (!contact.email.toLowerCase().endsWith(`@${domain}`)) continue;
    for (const pattern of PATTERNS) {
      if (guessEmail(pattern, domain, contact.first_name, contact.last_name) === contact.email.toLowerCase()) {
        votes.set(pattern, (votes.get(pattern) ?? 0) + 1);
        break;
      }
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [pattern, count] of votes) {
    if (count > bestCount) {
      best = pattern;
      bestCount = count;
    }
  }
  return best;
}

/** Ajoute un email deviné aux contacts qui n'en ont pas, d'après le format connu. */
export function fillGuessedEmails(contacts: Contact[], company: CompanyInfo): Contact[] {
  return contacts.map((contact) => {
    if (contact.email) return contact;
    const guessed = guessEmail(company.pattern, company.domain, contact.first_name, contact.last_name);
    return guessed ? { ...contact, email: guessed, email_origin: "guessed" } : contact;
  });
}

const NAME_PARTICLES = new Set(["de", "du", "des", "le", "la", "van", "von", "di", "da", "del", "d"]);

/** "Marie-Anne DE LA TOUR" -> { first: "Marie-Anne", last: "De La Tour" }. */
export function splitFullName(fullName: string): { first: string | null; last: string | null } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: null, last: null };
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

export function capitalizeName(value: string) {
  return value
    .toLowerCase()
    .split(/([\s-'’])/)
    .map((part, index) =>
      index > 0 && NAME_PARTICLES.has(part) ? part : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join("");
}

/** Contact construit à partir d'une source autre que Hunter/Snov. */
export function makeContact(input: {
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  email?: string | null;
  phone?: string | null;
  linkedin?: unknown;
  role?: ContactRole;
  source: Provider;
  source_url?: string | null;
  company: string | null;
  decision_maker?: boolean;
}): Contact {
  const fullName = [input.first_name, input.last_name].filter(Boolean).join(" ") || null;
  const email = input.email?.toLowerCase() ?? null;
  const decisionMaker = input.decision_maker ?? false;
  return {
    id: contactId(email, input.first_name, input.last_name),
    first_name: input.first_name,
    last_name: input.last_name,
    full_name: fullName,
    position: input.position,
    department: null,
    seniority: null,
    decision_maker: decisionMaker,
    role:
      input.role ??
      classifyRole({ position: input.position, department: null, seniority: null, decision_maker: decisionMaker }),
    email,
    email_origin: email ? "found" : "none",
    confidence: null,
    verification_status: null,
    phone: input.phone ?? null,
    linkedin_url: linkedinUrl(input.linkedin),
    twitter_url: null,
    profile_search_url: profileSearchUrl(fullName, input.company),
    sources_count: 0,
    source: input.source,
    source_url: input.source_url ?? null,
    snov_email_hash: null,
  };
}

export function nameKey(first: string | null, last: string | null) {
  if (!first || !last) return null;
  return `${slugName(first)}|${slugName(last)}`;
}

export function hunterEmailsToContacts(
  body: unknown,
  company: string | null,
): { contacts: Contact[]; generic: GenericEmail[] } {
  const data = asRecord(asRecord(body)?.data) ?? {};
  const raw = Array.isArray(data.emails) ? data.emails : [];
  const contacts: Contact[] = [];
  const generic: GenericEmail[] = [];

  for (const item of raw) {
    const record = asRecord(item);
    const email = firstString(record?.value);
    if (!record || !email) continue;
    const verification = asRecord(record.verification);
    const status = firstString(verification?.status, record.verification_status);

    if (record.type === "generic") {
      generic.push({
        email,
        hr_related: HR_GENERIC_PATTERN.test(email),
        verification_status: status,
        source: "hunter",
      });
      continue;
    }

    const first = firstString(record.first_name);
    const last = firstString(record.last_name);
    const position = firstString(record.position, record.position_raw);
    const department = firstString(record.department);
    const seniority = firstString(record.seniority);
    const decisionMaker = record.decision_maker === true;
    const fullName = [first, last].filter(Boolean).join(" ") || null;
    const sources = Array.isArray(record.sources) ? record.sources.length : 0;
    const phone = firstString(record.phone_number);

    contacts.push({
      id: contactId(email, first, last),
      first_name: first,
      last_name: last,
      full_name: fullName,
      position,
      department,
      seniority,
      decision_maker: decisionMaker,
      role: classifyRole({ position, department, seniority, decision_maker: decisionMaker }),
      email,
      email_origin: "found",
      confidence: toNumber(record.confidence),
      verification_status: status,
      phone,
      linkedin_url: linkedinUrl(record.linkedin),
      twitter_url: twitterUrl(record.twitter),
      profile_search_url: profileSearchUrl(fullName, company),
      sources_count: sources,
      source: "hunter",
      source_url: null,
      snov_email_hash: null,
    });
  }

  return { contacts, generic };
}

export function prospectToContact(
  prospect: {
    first_name: string | null;
    last_name: string | null;
    position: string | null;
    source_page: string | null;
    email_hash: string | null;
  },
  company: CompanyInfo,
): Contact {
  const fullName = [prospect.first_name, prospect.last_name].filter(Boolean).join(" ") || null;
  return {
    id: contactId(null, prospect.first_name, prospect.last_name),
    first_name: prospect.first_name,
    last_name: prospect.last_name,
    full_name: fullName,
    position: prospect.position,
    department: null,
    seniority: null,
    decision_maker: false,
    role: classifyRole({ position: prospect.position, department: null, seniority: null, decision_maker: false }),
    email: null,
    email_origin: "none",
    confidence: null,
    verification_status: null,
    phone: null,
    linkedin_url: linkedinUrl(prospect.source_page),
    twitter_url: null,
    profile_search_url: profileSearchUrl(fullName, company.name ?? company.domain),
    sources_count: 0,
    source: "snov",
    source_url: null,
    snov_email_hash: prospect.email_hash,
  };
}

export function genericFromEmails(emails: string[], source: Provider): GenericEmail[] {
  return emails.map((email) => ({
    email,
    hr_related: HR_GENERIC_PATTERN.test(email),
    verification_status: null,
    source,
  }));
}

const ROLE_WEIGHT: Record<ContactRole, number> = { recruiter: 100, hr: 80, manager: 45, other: 10 };

function contactScore(contact: Contact) {
  let score = ROLE_WEIGHT[contact.role];
  if (contact.email_origin === "found") score += 20;
  if (contact.email_origin === "guessed") score += 5;
  if (contact.verification_status === "valid") score += 15;
  if (contact.verification_status === "accept_all") score += 5;
  if (contact.verification_status === "invalid") score -= 40;
  if (contact.linkedin_url) score += 6;
  if (contact.phone) score += 6;
  score += (contact.confidence ?? 0) / 10;
  return score;
}

/** Fusionne les doublons (même email ou même nom) en gardant l'info la plus riche. */
export function mergeContacts(lists: Contact[][]): Contact[] {
  const byKey = new Map<string, Contact>();
  const nameIndex = new Map<string, string>();

  for (const contact of lists.flat()) {
    const name = nameKey(contact.first_name, contact.last_name);
    const existingKey =
      (contact.email && byKey.has(contact.email.toLowerCase()) ? contact.email.toLowerCase() : null) ??
      (name ? nameIndex.get(name) : undefined);

    if (!existingKey) {
      const key = contact.id;
      byKey.set(key, contact);
      if (name) nameIndex.set(name, key);
      continue;
    }

    const current = byKey.get(existingKey) as Contact;
    const keepEmail = current.email_origin === "found" ? current : contact.email_origin === "found" ? contact : current;
    byKey.set(existingKey, {
      ...current,
      email: keepEmail.email,
      email_origin: keepEmail.email_origin,
      verification_status: keepEmail.verification_status ?? current.verification_status,
      confidence: keepEmail.confidence ?? current.confidence,
      position: current.position ?? contact.position,
      phone: current.phone ?? contact.phone,
      linkedin_url: current.linkedin_url ?? contact.linkedin_url,
      twitter_url: current.twitter_url ?? contact.twitter_url,
      source_url: current.source_url ?? contact.source_url,
      decision_maker: current.decision_maker || contact.decision_maker,
      sources_count: current.sources_count + contact.sources_count + 1,
      snov_email_hash: current.snov_email_hash ?? contact.snov_email_hash,
      role: ROLE_WEIGHT[contact.role] > ROLE_WEIGHT[current.role] ? contact.role : current.role,
    });
  }

  return [...byKey.values()].sort((a, b) => contactScore(b) - contactScore(a));
}

export function mergeGeneric(lists: GenericEmail[][]): GenericEmail[] {
  const seen = new Map<string, GenericEmail>();
  for (const item of lists.flat()) {
    const key = item.email.toLowerCase();
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()].sort((a, b) => Number(b.hr_related) - Number(a.hr_related));
}

/** Liens gratuits pour creuser à la main là où les API s'arrêtent. */
export function buildSearchLinks(company: CompanyInfo, department: string): SearchLink[] {
  const name = company.name ?? company.domain?.split(".")[0] ?? "";
  if (!name) return [];
  const quoted = `"${name}"`;
  const links: SearchLink[] = [];

  if (company.linkedin_url && /linkedin\.com\/company\//i.test(company.linkedin_url)) {
    links.push({
      label: "Salariés RH sur la page LinkedIn",
      hint: "Onglet Personnes de l'entreprise, filtré sur le recrutement",
      url: `${company.linkedin_url.replace(/\/+$/, "")}/people/?keywords=${encodeURIComponent("recrutement")}`,
    });
  }

  if (department === "hr" || department === "all") {
    links.push(
      {
        label: "Recruteurs sur LinkedIn",
        hint: "Recherche de personnes : talent acquisition",
        url: linkedinPeopleSearch(`talent acquisition ${name}`),
      },
      {
        label: "Chargés de recrutement sur LinkedIn",
        hint: "Recherche de personnes : recruteur / RH",
        url: linkedinPeopleSearch(`recruteur ${name}`),
      },
      {
        label: "Recherche Google des profils RH",
        hint: "Profils LinkedIn publics RH de l'entreprise",
        url: google(
          `site:linkedin.com/in ("talent acquisition" OR recruteur OR recruteuse OR "chargé de recrutement" OR "ressources humaines" OR DRH OR "HR business partner") ${quoted}`,
        ),
      },
    );
  } else {
    links.push({
      label: "Profils de ce service sur Google",
      hint: "Profils LinkedIn publics",
      url: google(`site:linkedin.com/in ${department} ${quoted}`),
    });
  }

  if (company.careers_url) {
    links.push({
      label: "Page carrières du site",
      hint: "Trouvée sur le site de l'entreprise",
      url: company.careers_url,
    });
  }

  if (company.registry_url) {
    links.push({
      label: "Fiche officielle de l'entreprise",
      hint: "Annuaire des Entreprises : dirigeants, adresse, effectif",
      url: company.registry_url,
    });
  }

  if (company.domain) {
    links.push({
      label: "Page carrières (Google)",
      hint: "Offres et contact recrutement sur le site",
      url: google(`site:${company.domain} (carrières OR carrieres OR recrutement OR careers OR jobs OR "nous rejoindre")`),
    });
    links.push({
      label: "Emails publiés sur le web",
      hint: "Adresses visibles publiquement pour ce domaine",
      url: google(`"@${company.domain}" (recrutement OR rh OR jobs OR candidature)`),
    });
  }

  links.push(
    {
      label: "Offres sur Welcome to the Jungle",
      hint: "Souvent avec le nom du recruteur",
      url: `https://www.welcometothejungle.com/fr/jobs?query=${encodeURIComponent(name)}`,
    },
    {
      label: "Offres sur Indeed",
      hint: "Offres actives de l'entreprise",
      url: `https://fr.indeed.com/emplois?q=${encodeURIComponent(name)}`,
    },
  );

  return links;
}

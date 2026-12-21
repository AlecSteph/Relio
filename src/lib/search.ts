import {
  accountInfo,
  companyFind,
  domainSearch as hunterDomainSearch,
  emailFinder as hunterEmailFinder,
  emailVerifier as hunterEmailVerifier,
  HunterError,
  isHunterConfigured,
} from "./hunter";
import { getCachedSearch, saveCachedSearch } from "./cache";
import { isQuotaOrPlanError, isSnovConfigured, snovSearch } from "./snov";
import type {
  AccountStatus,
  EmailFinderResult,
  EmailVerifierResult,
  ProspectEmail,
  RecruiterSearchResponse,
  SearchResponse,
  SearchResult,
} from "./types";

const RECRUITER_PATTERN =
  /recrut|talent|rh\b|hr\b|human resources|people partner|chargé[e]? de recrutement|talent acquisition/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickPhone(record: Record<string, unknown>): string | null {
  const direct = record.phone_number ?? record.phone;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const phones = record.phones ?? record.phoneNumbers;
  if (Array.isArray(phones) && typeof phones[0] === "string" && phones[0].trim()) {
    return phones[0].trim();
  }
  return null;
}

function collectCompanyPhones(data: Record<string, unknown>): string[] {
  const found = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) found.add(value.trim());
  };
  add(data.phone);
  const site = asRecord(data.site);
  if (Array.isArray(site?.phoneNumbers)) {
    for (const item of site.phoneNumbers) add(item);
  }
  if (Array.isArray(data.phoneNumbers)) {
    for (const item of data.phoneNumbers) add(item);
  }
  return [...found];
}

function verificationStatus(record: Record<string, unknown>): string | null {
  const verification = asRecord(record.verification);
  if (typeof verification?.status === "string") return verification.status;
  if (typeof record.verification_status === "string") return record.verification_status;
  return null;
}

function normalizeHunter(body: unknown): SearchResult {
  const root = asRecord(body) ?? {};
  const data = asRecord(root.data) ?? root;
  const rawEmails = Array.isArray(data.emails) ? data.emails : [];

  const emails: ProspectEmail[] = rawEmails.flatMap((item) => {
    const record = asRecord(item);
    if (!record || typeof record.value !== "string") return [];
    return [
      {
        value: record.value,
        type: typeof record.type === "string" ? record.type : null,
        confidence: typeof record.confidence === "number" ? record.confidence : 0,
        first_name: typeof record.first_name === "string" ? record.first_name : null,
        last_name: typeof record.last_name === "string" ? record.last_name : null,
        position: typeof record.position === "string" ? record.position : null,
        department: typeof record.department === "string" ? record.department : null,
        phone_number: pickPhone(record),
        verification_status: verificationStatus(record),
      },
    ];
  });

  return {
    organization: typeof data.organization === "string" ? data.organization : undefined,
    domain: typeof data.domain === "string" ? data.domain : undefined,
    pattern: typeof data.pattern === "string" ? data.pattern : undefined,
    company_phones: collectCompanyPhones(data),
    emails,
  };
}

async function enrichHunterCompany(result: SearchResult): Promise<SearchResult> {
  const domain = result.domain?.trim();
  if (!domain) return result;
  try {
    const body = await companyFind(domain);
    const root = asRecord(body) ?? {};
    const data = asRecord(root.data) ?? root;
    const extra = collectCompanyPhones(data);
    if (extra.length === 0) return result;
    const merged = new Set([...(result.company_phones ?? []), ...extra]);
    return { ...result, company_phones: [...merged] };
  } catch {
    return result;
  }
}

function isRecruiter(email: ProspectEmail) {
  if (email.department === "hr") return true;
  const haystack = `${email.position ?? ""} ${email.department ?? ""}`;
  return RECRUITER_PATTERN.test(haystack);
}

function keepRecruiters(result: SearchResult): SearchResult {
  const emails = (result.emails ?? []).filter(isRecruiter);
  return { ...result, emails };
}

const CREDITS_MESSAGE =
  "Les crédits Hunter et Snov sont épuisés pour cette période. Réessaie plus tard ou change de clé.";

export async function searchEmails(
  query: string,
  department = "",
): Promise<SearchResponse> {
  const cached = getCachedSearch(query, department);

  if (isHunterConfigured()) {
    try {
      const result: SearchResponse = {
        source: "hunter",
        data: await enrichHunterCompany(
          normalizeHunter(await hunterDomainSearch(query, department)),
        ),
      };
      saveCachedSearch(query, department, result);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erreur Hunter.io";
      if (error instanceof HunterError && error.status === 451) throw error;
      if (!isQuotaOrPlanError(message) && !isSnovConfigured()) {
        if (cached) return cached;
        throw new Error(message);
      }
    }
  }

  if (isSnovConfigured()) {
    try {
      const result: SearchResponse = { source: "snov", data: await snovSearch(query, department) };
      saveCachedSearch(query, department, result);
      return result;
    } catch {
      if (cached) return cached;
    }
  }

  if (cached) return cached;

  throw new Error(CREDITS_MESSAGE);
}

export async function searchRecruiters(query: string): Promise<RecruiterSearchResponse> {
  const hr = await searchEmails(query, "hr");
  if ((hr.data.emails ?? []).length > 0) {
    return { ...hr, focus: "recruiters", data: keepRecruiters(hr.data) };
  }

  const all = await searchEmails(query, "");
  return {
    ...all,
    focus: "recruiters",
    data: keepRecruiters(all.data),
  };
}

function normalizeFinder(body: unknown): EmailFinderResult {
  const root = asRecord(body) ?? {};
  const data = asRecord(root.data) ?? {};
  const verification = asRecord(data.verification);

  return {
    email: typeof data.email === "string" ? data.email : null,
    score: typeof data.score === "number" ? data.score : 0,
    first_name: typeof data.first_name === "string" ? data.first_name : null,
    last_name: typeof data.last_name === "string" ? data.last_name : null,
    position: typeof data.position === "string" ? data.position : null,
    company: typeof data.company === "string" ? data.company : null,
    domain: typeof data.domain === "string" ? data.domain : null,
    phone_number: pickPhone(data),
    linkedin_url: typeof data.linkedin_url === "string" ? data.linkedin_url : null,
    verification_status:
      typeof verification?.status === "string" ? verification.status : null,
  };
}

export async function findEmailByName(input: {
  domain?: string;
  company?: string;
  first_name?: string;
  last_name?: string;
  full_name?: string;
}): Promise<EmailFinderResult> {
  if (!isHunterConfigured()) {
    throw new Error("HUNTER_API_KEY manquante dans .env.local");
  }
  return normalizeFinder(await hunterEmailFinder(input));
}

function normalizeVerifier(body: unknown, email: string): EmailVerifierResult {
  const root = asRecord(body) ?? {};
  const data = asRecord(root.data) ?? {};
  return {
    email: typeof data.email === "string" ? data.email : email,
    status: typeof data.status === "string" ? data.status : null,
    result: typeof data.result === "string" ? data.result : null,
    score: typeof data.score === "number" ? data.score : 0,
    disposable: Boolean(data.disposable),
    webmail: Boolean(data.webmail),
    accept_all: Boolean(data.accept_all),
  };
}

export async function verifyEmail(email: string): Promise<EmailVerifierResult> {
  if (!isHunterConfigured()) {
    throw new Error("HUNTER_API_KEY manquante dans .env.local");
  }
  return normalizeVerifier(await hunterEmailVerifier(email), email);
}

function remainingFrom(block: unknown): number | null {
  const record = asRecord(block);
  return typeof record?.remaining === "number" ? record.remaining : null;
}

export async function getAccountStatus(): Promise<AccountStatus> {
  const status: AccountStatus = {
    hunter: {
      configured: isHunterConfigured(),
      plan_name: null,
      searches_remaining: null,
      verifications_remaining: null,
      credits_remaining: null,
    },
    snov: { configured: isSnovConfigured() },
  };

  if (!status.hunter.configured) return status;

  try {
    const body = await accountInfo();
    const root = asRecord(body) ?? {};
    const data = asRecord(root.data) ?? {};
    const requests = asRecord(data.requests) ?? {};
    status.hunter.plan_name =
      typeof data.plan_name === "string" ? data.plan_name : null;
    status.hunter.searches_remaining = remainingFrom(requests.searches);
    status.hunter.verifications_remaining = remainingFrom(requests.verifications);
    status.hunter.credits_remaining = remainingFrom(requests.credits);
  } catch {
    // le statut reste partiel si Hunter ne répond pas
  }

  return status;
}

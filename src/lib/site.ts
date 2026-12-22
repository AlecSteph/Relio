import { capitalizeName, genericFromEmails, linkedinUrl, makeContact } from "./contacts";
import { isEmail } from "./email";
import { isValidSiren } from "./registry";
import { safeFetchText } from "./safe-fetch";
import type { Contact, GenericEmail } from "./types";

/**
 * Lecture du site de l'entreprise (gratuit) : accueil, contact, carrières,
 * équipe, mentions légales. Respecte robots.txt et ne lit que 8 pages.
 */

const MAX_PAGES = 8;

const LINK_KEYWORDS: [RegExp, number][] = [
  [/recrut|carri[eè]re|career|jobs?\b|emploi|rejoindre|join-?us|work-with-us|talent/i, 10],
  [/contact/i, 9],
  [/mentions?-?l[eé]gales?|legal|impressum|imprint/i, 8],
  [/[eé]quipe|team|qui-sommes|about|a-propos|notre-histoire|people/i, 6],
];

const FALLBACK_PATHS = [
  "/contact",
  "/mentions-legales",
  "/recrutement",
  "/carrieres",
  "/nous-rejoindre",
  "/careers",
  "/equipe",
  "/a-propos",
];

const WEBMAIL_DOMAINS = new Set([
  "gmail.com",
  "outlook.com",
  "outlook.fr",
  "hotmail.com",
  "hotmail.fr",
  "live.fr",
  "yahoo.fr",
  "yahoo.com",
  "orange.fr",
  "wanadoo.fr",
  "free.fr",
  "sfr.fr",
  "laposte.net",
  "icloud.com",
  "gmx.fr",
  "protonmail.com",
  "proton.me",
]);

const GENERIC_LOCAL =
  /^(contact|info|infos|hello|bonjour|accueil|admin|office|secretariat|commercial|sales|support|service|sav|rh|drh|hr|jobs?|careers?|carrieres?|recrutement|recruitment|emploi|candidature|presse|press|communication|compta|comptabilite|direction|noreply|no-reply|webmaster|marketing|partenariat|dpo|rgpd|privacy|team|equipe)\b/i;

const JOB_BOARD_PATTERN =
  /https?:\/\/(?:www\.)?(?:welcometothejungle\.com\/[a-z]{2}\/companies\/[\w-]+|jobs\.lever\.co\/[\w-]+|boards\.greenhouse\.io\/[\w-]+|apply\.workable\.com\/[\w-]+|[\w-]+\.teamtailor\.com|careers\.smartrecruiters\.com\/[\w-]+|jobs\.smartrecruiters\.com\/[\w-]+|[\w-]+\.jobaffinity\.fr|[\w-]+\.recruitee\.com|jobs\.ashbyhq\.com\/[\w-]+|[\w-]+\.flatchr\.io)/gi;

export type SiteScan = {
  pages: string[];
  contacts: Contact[];
  generic_emails: GenericEmail[];
  phones: string[];
  company_linkedin: string | null;
  careers_url: string | null;
  /** SIREN lu dans les mentions légales (RCS, SIREN, SIRET ou TVA). */
  siren: string | null;
};

const SIREN_PATTERNS = [
  /R\.?\s?C\.?\s?S\.?[^0-9]{0,40}?(\d{3}\s?\d{3}\s?\d{3})/i,
  /SIRE[NT]\s*(?:n°|no|num[ée]ro)?\s*:?\s*(\d{3}\s?\d{3}\s?\d{3})/i,
  /TVA[^0-9]{0,40}?FR\s?\d{2}\s?(\d{3}\s?\d{3}\s?\d{3})/i,
];

function findSiren(text: string) {
  for (const pattern of SIREN_PATTERNS) {
    const match = text.match(pattern);
    const siren = match?.[1]?.replace(/\s/g, "");
    if (siren && isValidSiren(siren)) return siren;
  }
  return null;
}

function decodeEntities(html: string) {
  return html
    .replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/\\\//g, "/")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&rsquo;/gi, "'");
}

function htmlToText(html: string) {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|td|section)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n");
}

function extractHrefs(html: string) {
  const hrefs: string[] = [];
  const pattern = /href\s*=\s*["']([^"'#][^"']*)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) hrefs.push(decodeEntities(match[1]).trim());
  return hrefs;
}

function parseRobots(text: string) {
  const disallow: string[] = [];
  let applies = false;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === "user-agent") {
      applies = lastWasAgent ? applies || value === "*" : value === "*";
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === "disallow" && applies && value) disallow.push(value.replace(/\*.*$/, ""));
  }
  return (path: string) => !disallow.some((rule) => rule && path.startsWith(rule));
}

/** Numéros d'exemple des formulaires : 06 12 34 56 78, 01 02 03 04 05, 06 00 00 00 00… */
function isPlaceholderPhone(national: string) {
  const tail = national.slice(2);
  const isArithmetic = (values: number[]) =>
    values.every((value, index) => index === 0 || value - values[index - 1] === values[1] - values[0]);
  const digits = tail.split("").map(Number);
  const pairs = (tail.match(/\d{2}/g) ?? []).map(Number);
  return isArithmetic(digits) || isArithmetic(pairs);
}

function normalizePhone(raw: string) {
  const digits = raw.replace(/[^\d+]/g, "");
  let national = digits;
  if (national.startsWith("+33")) national = `0${national.slice(3)}`;
  else if (national.startsWith("0033")) national = `0${national.slice(4)}`;
  national = national.replace(/^0\(0\)/, "0");
  if (/^0[1-9]\d{8}$/.test(national)) {
    if (isPlaceholderPhone(national)) return null;
    return national.replace(/(\d{2})(?=\d)/g, "$1 ").trim();
  }
  if (/^\+\d{8,15}$/.test(digits)) return digits;
  return null;
}

function namesFromLinkedinSlug(url: string) {
  const slug = url.split("/in/")[1]?.split(/[/?#]/)[0] ?? "";
  const tokens: string[] = [];
  for (const token of decodeURIComponent(slug).split("-")) {
    if (!/^[\p{L}]{2,}$/u.test(token)) break;
    tokens.push(token);
  }
  if (tokens.length < 2 || tokens.length > 4) return null;
  return { first: capitalizeName(tokens[0]), last: capitalizeName(tokens.slice(1).join(" ")) };
}

function namesFromEmail(local: string) {
  const match = local.match(/^([a-z]{2,})[._-]([a-z]{2,})$/i);
  if (!match || GENERIC_LOCAL.test(local)) return null;
  return { first: capitalizeName(match[1]), last: capitalizeName(match[2]) };
}

const PUBLICATION_PATTERN =
  /(?:directeur|directrice|responsable)\s+(?:de\s+(?:la\s+)?)?(?:la\s+)?publication\s*(?:est\s*)?[:\-–]?\s*(?:M\.|Mme|Mr|Monsieur|Madame)?\s*((?:[A-ZÀ-Ý][\p{L}'’-]+\s+){1,3}[A-ZÀ-Ý][\p{L}'’-]+)/u;

function isCompanyHost(host: string, domain: string) {
  const clean = host.toLowerCase().replace(/^www\./, "");
  return clean === domain || clean.endsWith(`.${domain}`);
}

export async function scanWebsite(domain: string, companyName: string | null): Promise<SiteScan> {
  const result: SiteScan = {
    pages: [],
    contacts: [],
    generic_emails: [],
    phones: [],
    company_linkedin: null,
    careers_url: null,
    siren: null,
  };

  const [robotsPage, home] = await Promise.all([
    safeFetchText(`https://${domain}/robots.txt`, 5000),
    safeFetchText(`https://${domain}/`).then(
      (page) => (page && page.status < 400 ? page : safeFetchText(`https://www.${domain}/`)),
    ),
  ]);
  if (!home || home.status >= 400 || !home.body) return result;

  const allowed = robotsPage && robotsPage.status === 200 ? parseRobots(robotsPage.body) : () => true;
  const base = new URL(home.url);

  const scored = new Map<string, number>();
  for (const href of extractHrefs(home.body)) {
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || !isCompanyHost(url.hostname, domain)) continue;
    url.hash = "";
    const key = url.toString();
    const score = LINK_KEYWORDS.reduce((best, [pattern, weight]) => (pattern.test(url.pathname) ? Math.max(best, weight) : best), 0);
    if (score > 0 && url.pathname !== base.pathname) scored.set(key, Math.max(scored.get(key) ?? 0, score));
  }

  const candidates = [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([url]) => url);
  for (const path of FALLBACK_PATHS) {
    if (candidates.length >= MAX_PAGES - 1) break;
    const url = new URL(path, base).toString();
    if (!candidates.includes(url)) candidates.push(url);
  }

  const toFetch = candidates.filter((url) => allowed(new URL(url).pathname)).slice(0, MAX_PAGES - 1);
  const pages = [home, ...(await Promise.all(toFetch.map((url) => safeFetchText(url, 7000))))].filter(
    (page): page is NonNullable<typeof page> => Boolean(page && page.status < 400 && page.body),
  );

  const emails = new Map<string, string>();
  const phones = new Map<string, string>();
  const people = new Map<string, Contact>();
  const company = companyName ?? domain;

  for (const page of pages) {
    result.pages.push(page.url);
    const path = new URL(page.url).pathname;
    if (!result.careers_url && /recrut|carri|career|jobs?\b|emploi|rejoindre|join/i.test(path)) {
      result.careers_url = page.url;
    }

    const hrefs = extractHrefs(page.body);
    const text = htmlToText(page.body);
    const deobfuscated = text
      .replace(/\s*[[(]\s*(?:at|arobase)\s*[\])]\s*/gi, "@")
      .replace(/\s*[[(]\s*(?:dot|point)\s*[\])]\s*/gi, ".");

    const found = [
      ...hrefs.filter((href) => /^mailto:/i.test(href)).map((href) => href.slice(7).split("?")[0]),
      ...(deobfuscated.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi) ?? []),
    ];
    for (const raw of found) {
      let email: string;
      try {
        email = decodeURIComponent(raw).trim().toLowerCase();
      } catch {
        continue;
      }
      if (!isEmail(email) || /\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(email)) continue;
      const emailDomain = email.split("@")[1] ?? "";
      if (!isCompanyHost(emailDomain, domain) && !WEBMAIL_DOMAINS.has(emailDomain)) continue;
      if (!emails.has(email)) emails.set(email, page.url);
    }

    for (const href of hrefs.filter((item) => /^tel:/i.test(item))) {
      const phone = normalizePhone(href.slice(4));
      if (phone) phones.set(phone.replace(/\D/g, ""), phone);
    }
    for (const raw of text.match(/(?:(?:\+|00)33[\s.-]?(?:\(0\)[\s.-]?)?|\b0)[1-9](?:[\s.-]?\d{2}){4}\b/g) ?? []) {
      const phone = normalizePhone(raw);
      if (phone) phones.set(phone.replace(/\D/g, ""), phone);
    }

    for (const href of hrefs) {
      if (/linkedin\.com\/company\//i.test(href) && !result.company_linkedin) {
        result.company_linkedin = linkedinUrl(href.split("?")[0]);
      }
      if (/linkedin\.com\/in\//i.test(href)) {
        const url = linkedinUrl(href.split("?")[0]);
        const names = url ? namesFromLinkedinSlug(url) : null;
        if (url && names) {
          const contact = makeContact({
            first_name: names.first,
            last_name: names.last,
            position: null,
            linkedin: url,
            source: "site",
            source_url: page.url,
            company,
          });
          people.set(contact.id, contact);
        }
      }
      for (const match of href.match(JOB_BOARD_PATTERN) ?? []) {
        result.careers_url ??= match;
      }
    }

    result.siren ??= findSiren(text);

    const publication = text.match(PUBLICATION_PATTERN);
    if (publication) {
      const [first, ...rest] = publication[1].trim().split(/\s+/);
      if (first && rest.length > 0) {
        const contact = makeContact({
          first_name: capitalizeName(first),
          last_name: capitalizeName(rest.join(" ")),
          position: "Directeur de la publication",
          role: "manager",
          decision_maker: true,
          source: "site",
          source_url: page.url,
          company,
        });
        people.set(contact.id, contact);
      }
    }
  }

  // Une adresse Gmail/Outlook sur le site d'une entreprise qui a son propre
  // domaine est presque toujours un exemple de formulaire : on l'écarte.
  const hasOwnDomainEmail = [...emails.keys()].some((email) => isCompanyHost(email.split("@")[1] ?? "", domain));
  if (hasOwnDomainEmail) {
    for (const email of [...emails.keys()]) {
      if (!isCompanyHost(email.split("@")[1] ?? "", domain)) emails.delete(email);
    }
  }

  const genericEmails: string[] = [];
  for (const [email, pageUrl] of emails) {
    const local = email.split("@")[0] ?? "";
    const names = isCompanyHost(email.split("@")[1] ?? "", domain) ? namesFromEmail(local) : null;
    if (names) {
      const contact = makeContact({
        first_name: names.first,
        last_name: names.last,
        position: null,
        email,
        source: "site",
        source_url: pageUrl,
        company,
      });
      people.set(contact.id, contact);
    } else {
      genericEmails.push(email);
    }
  }

  result.contacts = [...people.values()];
  result.generic_emails = genericFromEmails(genericEmails, "site");
  result.phones = [...phones.values()].slice(0, 5);
  return result;
}

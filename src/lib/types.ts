/** hunter / snov : bases payantes ; site : site de l'entreprise ; annuaire : registre officiel ; ia : recherche web par IA. */
export type Provider = "hunter" | "snov" | "site" | "annuaire" | "ia";

/** D'où vient le format d'email : Hunter, déduit d'emails trouvés, ou format le plus courant. */
export type PatternSource = "hunter" | "deduced" | "common";

/** recruiter > hr > manager > other : sert au tri et aux sections de l'écran. */
export type ContactRole = "recruiter" | "hr" | "manager" | "other";

export type EmailOrigin = "found" | "guessed" | "none";

export type Contact = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  position: string | null;
  department: string | null;
  seniority: string | null;
  decision_maker: boolean;
  role: ContactRole;
  email: string | null;
  email_origin: EmailOrigin;
  confidence: number | null;
  verification_status: string | null;
  phone: string | null;
  linkedin_url: string | null;
  twitter_url: string | null;
  /** Recherche Google/LinkedIn de la personne quand son profil n'est pas connu. */
  profile_search_url: string | null;
  sources_count: number;
  source: Provider;
  /** Page où l'information a été trouvée (site, annuaire, recherche IA). */
  source_url: string | null;
  /** Identifiant Snov pour lancer la recherche d'email de ce profil (1 crédit). */
  snov_email_hash: string | null;
};

export type GenericEmail = {
  email: string;
  hr_related: boolean;
  verification_status: string | null;
  source: Provider;
};

export type CompanyInfo = {
  name: string | null;
  domain: string | null;
  website: string | null;
  pattern: string | null;
  pattern_source: PatternSource | null;
  legal_name: string | null;
  siren: string | null;
  address: string | null;
  registry_url: string | null;
  careers_url: string | null;
  description: string | null;
  industry: string | null;
  size: string | null;
  location: string | null;
  phones: string[];
  linkedin_url: string | null;
};

export type SearchLink = {
  label: string;
  hint: string;
  url: string;
};

export type ContactSearchResponse = {
  query: string;
  department: string;
  deep: boolean;
  company: CompanyInfo;
  contacts: Contact[];
  generic_emails: GenericEmail[];
  links: SearchLink[];
  providers: Provider[];
  notes: string[];
  hunter_credits_used: number | null;
  cached: boolean;
};

export type EmailFinderResult = {
  email: string | null;
  score: number | null;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  company: string | null;
  domain: string | null;
  phone_number: string | null;
  linkedin_url: string | null;
  twitter_url: string | null;
  verification_status: string | null;
  profile_search_url: string | null;
  source: Provider;
};

export type EmailVerifierResult = {
  email: string;
  status: string | null;
  score: number | null;
  disposable: boolean;
  webmail: boolean;
  accept_all: boolean;
};

export type EnrichResult = {
  email: string;
  full_name: string | null;
  position: string | null;
  company: string | null;
  location: string | null;
  phone: string | null;
  linkedin_url: string | null;
  twitter_url: string | null;
};

export type ProspectEmailResult = {
  emails: { email: string; status: string | null }[];
};

/** gemini : Google Gemini + recherche Google ; groq : Groq Compound + recherche web. Gratuits. */
export type AiProvider = "gemini" | "groq";

export type AiSearchResponse = {
  contacts: Contact[];
  generic_emails: GenericEmail[];
  phones: string[];
  careers_url: string | null;
  domain: string | null;
  sources: string[];
  searches_used: number;
  provider: AiProvider;
};

export type AccountStatus = {
  ai: {
    configured: boolean;
  };
  hunter: {
    configured: boolean;
    plan_name: string | null;
    searches_remaining: number | null;
    verifications_remaining: number | null;
    credits_remaining: number | null;
    reset_date: string | null;
  };
  snov: {
    configured: boolean;
  };
};

export type ProspectEmail = {
  value: string;
  type: string | null;
  confidence: number;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  department: string | null;
  phone_number: string | null;
  verification_status?: string | null;
};

export type SearchResult = {
  organization?: string;
  domain?: string;
  pattern?: string;
  company_phones?: string[];
  emails?: ProspectEmail[];
};

export type SearchResponse = {
  source: "snov" | "hunter";
  data: SearchResult;
};

export type RecruiterSearchResponse = SearchResponse & {
  focus: "recruiters";
};

export type EmailFinderResult = {
  email: string | null;
  score: number;
  first_name: string | null;
  last_name: string | null;
  position: string | null;
  company: string | null;
  domain: string | null;
  phone_number: string | null;
  linkedin_url: string | null;
  verification_status: string | null;
};

export type EmailVerifierResult = {
  email: string;
  status: string | null;
  result: string | null;
  score: number;
  disposable: boolean;
  webmail: boolean;
  accept_all: boolean;
};

export type AccountStatus = {
  hunter: {
    configured: boolean;
    plan_name: string | null;
    searches_remaining: number | null;
    verifications_remaining: number | null;
    credits_remaining: number | null;
  };
  snov: {
    configured: boolean;
  };
};

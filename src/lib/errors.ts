export type AppErrorCode =
  | "quota"
  | "not_found"
  | "config"
  | "claimed"
  | "timeout"
  | "bad_input"
  | "upstream";

/**
 * Erreur dont le message peut être montré tel quel à l'utilisateur.
 * Tout autre type d'erreur est remplacé par un message générique côté API.
 */
export class AppError extends Error {
  status: number;
  code: AppErrorCode;

  constructor(message: string, status = 502, code: AppErrorCode = "upstream") {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
  }
}

export const QUOTA_PATTERN =
  /limit|billing|credit|quota|forfait|plan|usage|balance|not_enough|exceeded/i;

export function isQuotaError(error: unknown) {
  return error instanceof AppError && error.code === "quota";
}

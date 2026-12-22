/** Appel GET vers l'API du site, avec des messages d'erreur lisibles. */
export async function apiGet<T>(url: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new Error("Connexion au serveur impossible. Vérifie ta connexion internet.");
  }

  if (response.status === 401) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Session expirée, reconnecte-toi.");
  }

  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message =
      (body as { error?: unknown } | null)?.error ??
      (response.status === 504
        ? "Le serveur a mis trop de temps à répondre. Réessaie."
        : "Le service ne répond pas correctement. Réessaie.");
    throw new Error(String(message));
  }
  if (body === null) throw new Error("Réponse inattendue du serveur.");
  return body as T;
}

export function statusLabel(status: string | null | undefined) {
  switch (status) {
    case "valid":
      return "Vérifié";
    case "accept_all":
      return "Serveur « accepte tout »";
    case "invalid":
      return "Invalide";
    case "unknown":
      return "Incertain";
    case "webmail":
      return "Messagerie perso";
    case "disposable":
      return "Jetable";
    default:
      return status || "Non vérifié";
  }
}

export function statusTone(status: string | null | undefined) {
  if (status === "valid") return "bg-teal text-white";
  if (status === "invalid" || status === "disposable") return "bg-coral-soft text-coral";
  return "bg-stone text-muted";
}

/** Une cellule CSV sûre : guillemets doublés, pas de formule exécutée par Excel. */
function csvCell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const content = `\uFEFF${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

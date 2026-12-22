"use client";

import { useState } from "react";
import type {
  Contact,
  ContactRole,
  EmailVerifierResult,
  EnrichResult,
  ProspectEmailResult,
} from "@/lib/types";
import { apiGet, statusLabel, statusTone } from "./api";

const ROLE_LABEL: Record<ContactRole, string> = {
  recruiter: "Recruteur",
  hr: "RH",
  manager: "Décideur",
  other: "Autre service",
};

const ROLE_TONE: Record<ContactRole, string> = {
  recruiter: "bg-teal text-white",
  hr: "bg-teal-soft text-teal-dark",
  manager: "bg-ink/10 text-ink",
  other: "bg-stone text-muted",
};

const SOURCE_LABEL: Record<Contact["source"], string> = {
  hunter: "Hunter",
  snov: "Snov",
  site: "site de l’entreprise",
  annuaire: "annuaire officiel",
  ia: "recherche IA",
};

type Props = {
  contact: Contact;
  pattern: string | null;
  showRole?: boolean;
  copied: string;
  onCopy: (value: string) => void;
  onPatch: (id: string, patch: Partial<Contact>) => void;
  onSpent: () => void;
};

type Action = "verify" | "enrich" | "find" | null;

const chip = "rounded-full px-3 py-1 text-xs";
const actionButton =
  "rounded-full border border-line px-3 py-1 text-xs font-medium transition hover:border-teal disabled:cursor-wait disabled:opacity-60";

export default function ContactCard({
  contact,
  pattern,
  showRole = true,
  copied,
  onCopy,
  onPatch,
  onSpent,
}: Props) {
  const [busy, setBusy] = useState<Action>(null);
  const [message, setMessage] = useState("");

  async function run(action: Exclude<Action, null>, task: () => Promise<void>) {
    setBusy(action);
    setMessage("");
    try {
      await task();
      onSpent();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Action impossible");
    } finally {
      setBusy(null);
    }
  }

  const email = contact.email;
  const verified = contact.verification_status === "valid" || contact.verification_status === "invalid";
  const canEnrich = Boolean(email && contact.email_origin === "found" && (!contact.linkedin_url || !contact.phone));
  const canFind = Boolean(contact.snov_email_hash && contact.email_origin !== "found");

  const verify = () =>
    run("verify", async () => {
      if (!email) return;
      const { data } = await apiGet<{ data: EmailVerifierResult }>(
        `/api/email-verifier?email=${encodeURIComponent(email)}`,
      );
      onPatch(contact.id, {
        verification_status: data.status,
        email_origin: data.status === "valid" ? "found" : contact.email_origin,
      });
    });

  const enrich = () =>
    run("enrich", async () => {
      if (!email) return;
      const { data } = await apiGet<{ data: EnrichResult }>(`/api/enrich?email=${encodeURIComponent(email)}`);
      const patch: Partial<Contact> = {
        linkedin_url: contact.linkedin_url ?? data.linkedin_url,
        phone: contact.phone ?? data.phone,
        twitter_url: contact.twitter_url ?? data.twitter_url,
        position: contact.position ?? data.position,
      };
      onPatch(contact.id, patch);
      if (!data.linkedin_url && !data.phone) setMessage("Pas de LinkedIn ni de téléphone public pour cet email.");
    });

  const findEmail = () =>
    run("find", async () => {
      if (!contact.snov_email_hash) return;
      const { data } = await apiGet<{ data: ProspectEmailResult }>(
        `/api/prospect-email?hash=${encodeURIComponent(contact.snov_email_hash)}`,
      );
      const best = data.emails.find((item) => item.status === "valid") ?? data.emails[0];
      if (!best) {
        onPatch(contact.id, { snov_email_hash: null });
        setMessage("Aucun email trouvé pour ce profil.");
        return;
      }
      onPatch(contact.id, {
        email: best.email,
        email_origin: "found",
        verification_status: best.status,
        snov_email_hash: null,
      });
    });

  return (
    <li className="rounded-3xl border border-line bg-paper p-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold">{contact.full_name || "Nom inconnu"}</p>
            {showRole && <span className={`${chip} ${ROLE_TONE[contact.role]}`}>{ROLE_LABEL[contact.role]}</span>}
          </div>
          <p className="text-sm text-muted">{contact.position || "Poste non précisé"}</p>

          {email ? (
            <p className="mt-2 break-all font-medium text-teal-dark">
              {email}
              {contact.email_origin === "guessed" && (
                <span className="ml-2 rounded-full bg-coral-soft px-2 py-0.5 text-[11px] font-normal text-coral">
                  deviné{pattern ? ` · ${pattern}` : ""}
                </span>
              )}
            </p>
          ) : (
            <p className="mt-2 text-sm text-muted">Email pas encore connu</p>
          )}

          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {contact.phone && (
              <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} className="text-ink hover:underline">
                ☎ {contact.phone}
              </a>
            )}
            {contact.linkedin_url ? (
              <a
                href={contact.linkedin_url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-teal-dark hover:underline"
              >
                Profil LinkedIn ↗
              </a>
            ) : (
              contact.profile_search_url && (
                <a
                  href={contact.profile_search_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-muted hover:text-teal-dark hover:underline"
                >
                  Chercher son LinkedIn ↗
                </a>
              )
            )}
            {contact.twitter_url && (
              <a href={contact.twitter_url} target="_blank" rel="noopener noreferrer" className="text-muted hover:underline">
                X / Twitter ↗
              </a>
            )}
          </div>

          <p className="mt-2 text-xs text-muted">
            Trouvé via {SOURCE_LABEL[contact.source]}
            {contact.sources_count > 1 ? ` et ${contact.sources_count - 1} autre(s) source(s)` : ""}
            {contact.source_url && (
              <>
                {" · "}
                <a href={contact.source_url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  Source ↗
                </a>
              </>
            )}
          </p>

          {message && <p className="mt-2 text-xs text-coral">{message}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2 md:max-w-[45%] md:justify-end">
          {contact.confidence !== null && <span className={`${chip} bg-stone text-muted`}>Score {contact.confidence}</span>}
          {email && (
            <span className={`${chip} ${statusTone(contact.verification_status)}`}>
              {statusLabel(contact.verification_status)}
            </span>
          )}
          {email && (
            <button type="button" onClick={() => onCopy(email)} className={actionButton}>
              {copied === email ? "Copié" : "Copier"}
            </button>
          )}
          {email && (
            <a href={`mailto:${email}`} className={actionButton}>
              Écrire
            </a>
          )}
          {email && !verified && (
            <button
              type="button"
              onClick={verify}
              disabled={busy !== null}
              className={actionButton}
              title="Vérification Hunter : environ 0,5 crédit"
            >
              {busy === "verify" ? "Vérification…" : "Vérifier"}
            </button>
          )}
          {canFind && (
            <button
              type="button"
              onClick={findEmail}
              disabled={busy !== null}
              className={`${actionButton} border-teal text-teal-dark`}
              title="Recherche Snov : 1 crédit si un email est trouvé"
            >
              {busy === "find" ? "Recherche…" : "Trouver l'email"}
            </button>
          )}
          {canEnrich && (
            <button
              type="button"
              onClick={enrich}
              disabled={busy !== null}
              className={actionButton}
              title="Profil Hunter : environ 0,2 crédit"
            >
              {busy === "enrich" ? "Recherche…" : "LinkedIn / tél."}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

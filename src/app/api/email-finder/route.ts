import { NextResponse } from "next/server";
import { errorResponse, guardApi, jsonError } from "@/lib/api-guard";
import { findPerson } from "@/lib/search";

export const maxDuration = 60;

/**
 * GET /api/email-finder?first_name=Marie&last_name=Martin&company=capgemini.com
 * GET /api/email-finder?linkedin=https://www.linkedin.com/in/marie-martin
 */
export async function GET(request: Request) {
  const blocked = await guardApi(request);
  if (blocked) return blocked;

  const { searchParams } = new URL(request.url);
  const read = (key: string) => searchParams.get(key)?.trim().slice(0, 200) ?? "";
  const linkedin = read("linkedin");
  const company = read("company") || read("domain");
  const firstName = read("first_name");
  const lastName = read("last_name");

  if (!linkedin) {
    if (!firstName || !lastName) return jsonError("Indique le prénom et le nom, ou un lien LinkedIn.");
    if (!company) return jsonError("Indique l'entreprise ou son site.");
  }

  try {
    const data = await findPerson({ first_name: firstName, last_name: lastName, company, linkedin });
    return NextResponse.json({ data });
  } catch (error) {
    return errorResponse(error);
  }
}

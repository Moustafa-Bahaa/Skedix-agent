import type { Classification } from "@/modules/conversations/classification";
import type { BrandProfile } from "../brand";
import { fastStructured, writeStructured } from "../llm";
import type { CommentInput, DraftMaterial } from "./describe";
import { classifyRequest, draftRequest } from "./requests";

export type { CommentInput, DraftMaterial, StyleExample } from "./describe";
export { ReplySchema } from "./requests";

/** Fast model: classify every incoming comment. */
export const classifyComment = async (brand: BrandProfile, c: CommentInput, signal?: AbortSignal) => fastStructured({ ...classifyRequest(brand, c), signal });

/** Draft a reply (requests.ts says with which model). */
export async function draftReply(brand: BrandProfile, c: CommentInput, cls: Classification, material: DraftMaterial, signal?: AbortSignal) {
  const { how, args } = draftRequest(brand, c, cls, material);
  return (how === "write" ? writeStructured : fastStructured)({ ...args, signal });
}

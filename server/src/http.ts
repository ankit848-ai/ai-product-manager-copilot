import type { NextFunction, Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { config } from "./config.ts";
import { User, Workspace, type WorkspaceDoc } from "./models.ts";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

declare global {
  namespace Express { interface Request { user: { id: string; name: string; email: string }; ws: WorkspaceDoc; role: Role } }
}
export type Role = "Admin" | "PM" | "Viewer";
const LEVEL: Record<Role, number> = { Viewer: 1, PM: 2, Admin: 3 };

export const hash = (password: string) => bcrypt.hash(password, 11);
export const matches = (password: string, stored: string) => bcrypt.compare(password, stored);
export const sign = (userId: string) => jwt.sign({}, config.jwtSecret, { subject: userId, expiresIn: "12h", algorithm: "HS256" });

export async function signedIn(req: Request, _res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace(/^Bearer /, "");
  let userId: string | undefined;
  try { userId = jwt.verify(token ?? "", config.jwtSecret, { algorithms: ["HS256"] }).sub as string; } catch { /* handled below */ }
  const user = userId ? await User.findById(userId) : null;
  if (!user) throw new HttpError(401, "Sign in to continue.");
  req.user = { id: user.id, name: user.name, email: user.email };
  next();
}

/** Loads the workspace from the URL and checks membership, so no route can skip isolation. */
export async function member(req: Request, _res: Response, next: NextFunction) {
  const id = String(req.params.ws);
  const ws = mongoose.isValidObjectId(id) ? await Workspace.findOne({ _id: id, "members.userId": req.user.id }) : null;
  if (!ws) throw new HttpError(404, "Workspace not found.");
  req.ws = ws;
  req.role = ws.members.find((m) => String(m.userId) === req.user.id)!.role as Role;
  next();
}

export const needs = (role: Role) => (req: Request, _res: Response, next: NextFunction) => {
  if (LEVEL[req.role] < LEVEL[role]) throw new HttpError(403, `Only ${role === "PM" ? "PMs and admins" : "admins"} can do this.`);
  next();
};

export function objectId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) throw new HttpError(404, "Not found.");
  return value;
}

export function onError(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
  if (err instanceof ZodError) return void res.status(400).json({ error: err.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ` : "") + i.message).join(". ") });
  if ((err as { code?: string }).code === "LIMIT_FILE_SIZE") return void res.status(413).json({ error: "The file is larger than 15 MB. Split it and import the parts." });
  if ((err as { type?: string }).type === "entity.parse.failed") return void res.status(400).json({ error: "The request could not be read." });
  console.error(err);
  res.status(500).json({ error: "Something failed on the server. The details are in the server log." });
}

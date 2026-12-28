import { Router } from "express";
import { config } from "../config.js";
import { getDb } from "../db.js";
import { HttpError, asyncRoute } from "../errors.js";
import { publicMember, requireAuth } from "../auth.js";
import { sessionCookie, expiredSessionCookie, verifyPassword, signSession } from "../security.js";

export const authRouter = Router();

authRouter.post("/api/auth/login", asyncRoute(async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== "string" || typeof password !== "string") {
    throw new HttpError(400, "VALIDATION_ERROR", "请提供用户名与密码");
  }
  const member = await getDb().collection("members").findOne({ username: username.trim().toLowerCase() });
  if (!member || !verifyPassword(password, member.passwordHash)) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "用户名或密码不正确");
  }
  const token = signSession({ sub: member._id, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 }, config.sessionSecret);
  res.setHeader("Set-Cookie", sessionCookie(token, 7 * 24 * 60 * 60));
  res.json({ ok: true, user: publicMember(member) });
}));

authRouter.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", expiredSessionCookie());
  res.json({ ok: true });
});

authRouter.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ ok: true, user: publicMember(req.user) });
});

import { getDb } from "./db.js";
import { config } from "./config.js";
import { HttpError, asyncRoute } from "./errors.js";
import { parseCookies, verifySessionToken } from "./security.js";

export const attachUser = asyncRoute(async (req, res, next) => {
  req.user = null;
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.tt_session;
  if (token) {
    const payload = verifySessionToken(token, config.sessionSecret);
    if (payload) {
      const member = await getDb().collection("members").findOne({ _id: payload.sub });
      if (member) req.user = member;
    }
  }
  next();
});

export function requireAuth(req, res, next) {
  if (!req.user) return next(new HttpError(401, "UNAUTHENTICATED", "请先登录"));
  return next();
}

export function requireCoordinator(req, res, next) {
  if (!req.user) return next(new HttpError(401, "UNAUTHENTICATED", "请先登录"));
  if (req.user.role !== "coordinator") return next(new HttpError(403, "FORBIDDEN", "仅协调员可以执行此操作"));
  return next();
}

export function publicMember(member) {
  if (!member) return null;
  return {
    id: member._id,
    username: member.username,
    displayName: member.displayName,
    role: member.role
  };
}

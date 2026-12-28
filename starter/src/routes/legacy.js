import { Router } from "express";
import { asyncRoute, HttpError } from "../errors.js";
import { requireAuth, requireCoordinator } from "../auth.js";
import { listRoles, createRole, updateRole } from "../domain/roles.js";
import { createMember, listMembers, upsertAccreditation } from "../domain/members.js";
import { createShift, listAllShifts, listShiftsForMember, serializeShift, updateShift, verifyCheckin } from "../domain/shifts.js";
import { getDb } from "../db.js";
import { parsePagination, parseDateFilter } from "../domain/common.js";

export const legacyRouter = Router();

legacyRouter.get("/api/health", asyncRoute(async (req, res) => {
  await getDb().command({ ping: 1 });
  res.json({ ok: true, service: "tidalturn-swap", database: "ok" });
}));

legacyRouter.get("/api/roles", requireAuth, asyncRoute(async (req, res) => {
  res.json({ ok: true, roles: await listRoles() });
}));

legacyRouter.post("/api/curator/roles", requireCoordinator, asyncRoute(async (req, res) => {
  const role = await createRole(req.body ?? {});
  res.status(201).json({ ok: true, role });
}));

legacyRouter.patch("/api/curator/roles/:id", requireCoordinator, asyncRoute(async (req, res) => {
  const role = await updateRole(req.params.id, req.body ?? {});
  res.json({ ok: true, role });
}));

legacyRouter.get("/api/curator/members", requireCoordinator, asyncRoute(async (req, res) => {
  res.json({ ok: true, members: await listMembers() });
}));

legacyRouter.post("/api/curator/members", requireCoordinator, asyncRoute(async (req, res) => {
  const member = await createMember(req.body ?? {});
  res.status(201).json({ ok: true, member });
}));

legacyRouter.post("/api/curator/accreditations", requireCoordinator, asyncRoute(async (req, res) => {
  const accreditation = await upsertAccreditation(req.body ?? {});
  res.json({ ok: true, accreditation });
}));

legacyRouter.get("/api/shifts/mine", requireAuth, asyncRoute(async (req, res) => {
  res.json({ ok: true, shifts: await listShiftsForMember(req.user._id) });
}));

legacyRouter.get("/api/curator/shifts", requireCoordinator, asyncRoute(async (req, res) => {
  res.json({ ok: true, shifts: await listAllShifts() });
}));

legacyRouter.post("/api/curator/shifts", requireCoordinator, asyncRoute(async (req, res) => {
  const shift = await createShift(req.body ?? {});
  res.status(201).json({ ok: true, shift });
}));

legacyRouter.patch("/api/curator/shifts/:id", requireCoordinator, asyncRoute(async (req, res) => {
  const shift = await updateShift(req.params.id, req.body ?? {});
  res.json({ ok: true, shift });
}));

legacyRouter.post("/api/curator/checkins", requireCoordinator, asyncRoute(async (req, res) => {
  const checkin = await verifyCheckin({ ...(req.body ?? {}), verifiedBy: req.user._id });
  res.status(201).json({ ok: true, checkin });
}));

export const pageRouter = Router();

pageRouter.get("/api/swaps", (req, res) => {
  res.status(501).json({ ok: false, error: "NOT_IMPLEMENTED", message: "换班发布与浏览接口尚未实现" });
});

pageRouter.get("/api/swaps/mine", (req, res) => {
  res.status(501).json({ ok: false, error: "NOT_IMPLEMENTED", message: "我的换班接口尚未实现" });
});

pageRouter.get("/api/applications/mine", (req, res) => {
  res.status(501).json({ ok: false, error: "NOT_IMPLEMENTED", message: "我的申请接口尚未实现" });
});

pageRouter.all("/api/swaps/*splat", (req, res) => {
  res.status(501).json({ ok: false, error: "NOT_IMPLEMENTED", message: "换班与申请接口尚未实现" });
});

pageRouter.get("/api/curator/dashboard", (req, res) => {
  res.status(501).json({ ok: false, error: "NOT_IMPLEMENTED", message: "协调员换班看板接口尚未实现" });
});

pageRouter.get("/api/curator/audit", (req, res) => {
  res.status(501).json({ ok: false, error: "NOT_IMPLEMENTED", message: "换班审计接口尚未实现" });
});

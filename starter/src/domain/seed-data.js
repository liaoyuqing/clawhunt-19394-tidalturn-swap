import crypto from "node:crypto";
import { hashPassword } from "../security.js";

export const SYNTHETIC_PASSWORD = "TideTurn!2026";

const DAY = 24 * 60 * 60 * 1000;

function festivalAnchor(anchorDate) {
  if (anchorDate) {
    const fixed = new Date(anchorDate + "T00:00:00.000Z");
    if (Number.isNaN(fixed.getTime())) throw new Error("SEED_ANCHOR_DATE must use YYYY-MM-DD");
    return fixed;
  }
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function seedPlan(anchorDate = "") {
  const anchor = festivalAnchor(anchorDate);
  const festivalStart = new Date(anchor.getTime() + 30 * DAY);
  const at = (dayOffset, hour, minute = 0) =>
    new Date(festivalStart.getTime() + dayOffset * DAY + hour * 60 * 60 * 1000 + minute * 60 * 1000);
  const festivalEnd = at(2, 22, 0);
  const farValidity = new Date(festivalEnd.getTime() + 60 * DAY);
  const members = [
    { id: "mem_rowan", username: "rowan", displayName: "Rowan Vale", role: "coordinator" },
    { id: "mem_sasha", username: "sasha", displayName: "Sasha Merrow", role: "coordinator" },
    { id: "mem_mira", username: "mira", displayName: "Mira Quill", role: "volunteer" },
    { id: "mem_jonas", username: "jonas", displayName: "Jonas Reed", role: "volunteer" },
    { id: "mem_talia", username: "talia", displayName: "Talia Finch", role: "volunteer" },
    { id: "mem_owen", username: "owen", displayName: "Owen Marsh", role: "volunteer" },
    { id: "mem_priya", username: "priya", displayName: "Priya Lantern", role: "volunteer" },
    { id: "mem_dante", username: "dante", displayName: "Dante Cove", role: "volunteer" }
  ];
  const roles = [
    { id: "art-guide", name: "艺术导览", requiredQualifications: ["general", "art-walk"] },
    { id: "stage-aide", name: "舞台协助", requiredQualifications: ["general", "rigging"] },
    { id: "garden-host", name: "花园维护", requiredQualifications: ["general", "botany"] },
    { id: "gate-steward", name: "入口接待", requiredQualifications: ["general", "gate"] },
    { id: "access-liaison", name: "无障碍联络", requiredQualifications: ["general", "access"] }
  ];
  const qualifications = {
    mem_rowan: ["general"],
    mem_sasha: ["general"],
    mem_mira: ["general", "art-walk", "rigging"],
    mem_jonas: ["general", "art-walk", "botany"],
    mem_talia: ["general", "rigging", "gate"],
    mem_owen: ["general", "botany", "access"],
    mem_priya: ["general", "art-walk", "access"],
    mem_dante: ["general", "rigging", "gate", "art-walk"]
  };
  const shifts = [
    {
      id: "shf_d1_gallery",
      title: "海岸画廊导览",
      roleId: "art-guide",
      startAt: at(0, 9, 0),
      endAt: at(0, 13, 0),
      assignedMemberId: "mem_mira"
    },
    {
      id: "shf_d1_stage",
      title: "潮汐舞台装台",
      roleId: "stage-aide",
      startAt: at(0, 14, 0),
      endAt: at(0, 18, 0),
      assignedMemberId: "mem_jonas"
    },
    {
      id: "shf_d2_gate",
      title: "北门入场接待",
      roleId: "gate-steward",
      startAt: at(1, 10, 0),
      endAt: at(1, 14, 0),
      assignedMemberId: "mem_talia"
    },
    {
      id: "shf_d2_garden",
      title: "盐风花园养护",
      roleId: "garden-host",
      startAt: at(1, 15, 0),
      endAt: at(1, 19, 0),
      assignedMemberId: "mem_dante"
    },
    {
      id: "shf_d3_stage",
      title: "闭幕舞台撤场",
      roleId: "stage-aide",
      startAt: at(2, 12, 0),
      endAt: at(2, 16, 0),
      assignedMemberId: "mem_dante"
    }
  ];
  return {
    festivalStart: festivalStart.toISOString(),
    festivalEnd: festivalEnd.toISOString(),
    members: members.map((member) => ({ ...member, passwordHash: hashPassword(SYNTHETIC_PASSWORD) })),
    roles,
    qualifications,
    shifts,
    farValidity,
    accreditations: Object.entries(qualifications).flatMap(([memberId, codes]) =>
      codes.map((code) => ({
        id: "acc_" + memberId.replace("mem_", "") + "_" + code.replace(/-/g, "_"),
        memberId,
        code,
        validUntil: farValidity
      }))
    )
  };
}

export function seedSummary(plan) {
  const durationHours = plan.shifts.reduce((sum, shift) => sum + (shift.endAt.getTime() - shift.startAt.getTime()) / 3600000, 0);
  return {
    members: plan.members.length,
    coordinators: plan.members.filter((member) => member.role === "coordinator").length,
    volunteers: plan.members.filter((member) => member.role === "volunteer").length,
    roles: plan.roles.length,
    shifts: plan.shifts.length,
    scheduledHours: durationHours,
    accreditations: plan.accreditations.length,
    festivalStart: plan.festivalStart,
    festivalEnd: plan.festivalEnd
  };
}

export function seedDigest(plan) {
  const canonical = {
    members: plan.members.map(({ id, username, role }) => ({ id, username, role })),
    roles: plan.roles,
    shifts: plan.shifts.map((shift) => ({
      id: shift.id,
      roleId: shift.roleId,
      assignedMemberId: shift.assignedMemberId,
      startAt: shift.startAt.toISOString(),
      endAt: shift.endAt.toISOString()
    })),
    qualifications: Object.keys(plan.qualifications).sort().map((memberId) => ({
      memberId,
      codes: [...plan.qualifications[memberId]].sort()
    }))
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

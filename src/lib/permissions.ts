import type { Role } from "./types";

export const CAN = {
  viewKitchen: ["kitchen", "reception", "reception_lead", "manager"] as Role[],
  editBreakfast: ["reception", "reception_lead", "kitchen", "manager"] as Role[],
  confirmBreakfast: ["kitchen", "manager"] as Role[],
  viewReports: ["manager", "reception"] as Role[],
  viewSalesRevenue: ["manager"] as Role[],
  exportOtaRevenue: ["reception_lead", "manager"] as Role[],
  viewLedger: ["manager"] as Role[],
  viewOwner: ["owner"] as Role[],
  viewAccounting: ["accounting"] as Role[],
  viewRoomChart: ["accounting"] as Role[],
  viewBookings: ["accounting"] as Role[],
  viewPayments: ["accounting", "manager", "reception", "reception_lead"] as Role[],
  viewGuestPii: ["reception", "reception_lead", "hk", "manager", "owner"] as Role[],
  manageStaff: ["manager"] as Role[],
  manageSettings: ["manager"] as Role[],
  viewAudit: ["manager"] as Role[],
  viewControl: ["manager"] as Role[],
  manageRooms: ["manager"] as Role[],
  manageSales: ["reception", "reception_lead", "manager"] as Role[],
  approveBookingChange: ["reception_lead", "manager"] as Role[],
  cancelBooking: ["manager"] as Role[],
  editBookingDeposit: ["manager"] as Role[],
  reassignBookingRoom: ["reception_lead", "manager"] as Role[],
  editBookingPrice: ["reception_lead", "manager"] as Role[],
  manageRates: ["manager"] as Role[],
  manageExpenses: ["manager"] as Role[],
};

export function can(role: Role, action: keyof typeof CAN) {
  return CAN[action].includes(role);
}

export function canReviewBookingRequest(actor: Role, requester: Role | string) {
  if (actor === "manager") return true;
  return can(actor, "approveBookingChange") && requester === "reception";
}

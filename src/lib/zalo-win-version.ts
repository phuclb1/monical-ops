export const ZALO_WIN_REQUIRED_VERSION = "1.1.0";

const AGENT_VERSION_KEY = "zalo_agent_version";

export function zaloAgentVersionKey() {
  return AGENT_VERSION_KEY;
}

export function parseSemver(value: string): [number, number, number] | null {
  const match = String(value || "")
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function versionAtLeast(actual: string, required = ZALO_WIN_REQUIRED_VERSION) {
  const left = parseSemver(actual);
  const right = parseSemver(required);
  if (!left || !right) return false;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] > right[i]) return true;
    if (left[i] < right[i]) return false;
  }
  return true;
}

export function normalizeAgentVersion(value: string) {
  const parsed = parseSemver(value);
  if (!parsed) return "";
  return `${parsed[0]}.${parsed[1]}.${parsed[2]}`;
}

export function zaloWinVersionStatus(actual: string, online: boolean) {
  if (!online) {
    return {
      tone: "warn" as const,
      label: "offline",
      detail: "Máy gửi không poll gần đây.",
      updated: false,
    };
  }
  const version = normalizeAgentVersion(actual);
  if (!version) {
    return {
      tone: "warn" as const,
      label: "cần cập nhật",
      detail: `Agent đang chạy nhưng chưa báo version. Yêu cầu ≥ ${ZALO_WIN_REQUIRED_VERSION}.`,
      updated: false,
    };
  }
  if (versionAtLeast(version)) {
    return {
      tone: "ok" as const,
      label: "đã cập nhật",
      detail: `Máy gửi v${version}.`,
      updated: true,
    };
  }
  return {
    tone: "warn" as const,
    label: "cần cập nhật",
    detail: `Máy gửi v${version}. Yêu cầu ≥ ${ZALO_WIN_REQUIRED_VERSION}.`,
    updated: false,
  };
}

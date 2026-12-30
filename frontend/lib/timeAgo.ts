/** The API sends UTC without a time zone. */
export function timeAgo(createdAt: string) {
  const minutes = Math.floor((Date.now() - Date.parse(`${createdAt}Z`)) / 60_000);
  if (minutes < 1) return "Just now";
  const format = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 60 * 24) return format.format(-Math.floor(minutes / 60), "hour");
  return format.format(-Math.floor(minutes / (60 * 24)), "day");
}

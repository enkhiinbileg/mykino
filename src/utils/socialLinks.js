export const FACEBOOK_PAGE_URL =
  "https://www.facebook.com/profile.php?id=61596990104913";

export const SOCIAL_LINKS = [
  {
    id: "facebook",
    name: "Facebook",
    badge: "Албан ёсны хуудас",
    handle: "UZVERSE · Facebook",
    description:
      "Шинэ анги, орчуулгын мэдээ, урамшуулал болон санал хүсэлтээ манай Facebook хуудсаар дамжуулан аваарай.",
    url: FACEBOOK_PAGE_URL,
    cta: "Facebook руу орох",
    accent: "#1877f2",
  },
];

export function openSocialLink(url, event) {
  if (!url) return;
  if (typeof window !== "undefined" && typeof window.electron?.openExternal === "function") {
    event?.preventDefault?.();
    window.electron.openExternal(url);
  }
}

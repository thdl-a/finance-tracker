import { permanentRedirect } from "next/navigation";

/** Overview merged into the Dashboard: old links and bookmarks land there. */
export default function OverviewPage() {
  permanentRedirect("/");
}

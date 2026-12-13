import { redirect } from "next/navigation";

// The proxy normally redirects "/" before this renders.
export default function Home() {
  redirect("/map");
}

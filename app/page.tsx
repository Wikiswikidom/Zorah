import { redirect } from "next/navigation";

export default function Home() {
  // Keep the brand homepage public and consistent for signed-in and signed-out visitors.
  // The Shop link remains the explicit route into the catalogue.
  redirect("/landing");
}

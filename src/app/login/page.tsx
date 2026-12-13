import { Suspense } from "react";
import LoginCard from "./LoginCard";

export default function LoginPage() {
  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-b from-sky-400 to-sky-200 p-6">
      <Suspense>
        <LoginCard />
      </Suspense>
    </div>
  );
}

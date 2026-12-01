import { StudioDashboard } from "@/components/StudioDashboard";

export default function HomePage() {
  const isCloudBuild = Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_URL ||
      process.env.NEXT_PUBLIC_DEFAULT_MODE === "replay",
  );
  return (
    <StudioDashboard initialDataSource={isCloudBuild ? "replay" : "live"} />
  );
}
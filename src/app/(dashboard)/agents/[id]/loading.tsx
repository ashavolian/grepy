import { LoadingFrog } from "@/components/LoadingFrog";

export default function AgentLoading() {
  return (
    <div className="flex h-full items-center justify-center bg-[#09090b]">
      <LoadingFrog size={56} />
    </div>
  );
}

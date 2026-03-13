import Image from "next/image";

export function LoadingFrog({ size = 48 }: { size?: number }) {
  return (
    <div className="animate-frog-enter">
      <div className="animate-frog-float">
        <Image
          src="/loading-frog.gif"
          alt="Loading"
          width={size}
          height={size}
          unoptimized
          priority
        />
      </div>
    </div>
  );
}

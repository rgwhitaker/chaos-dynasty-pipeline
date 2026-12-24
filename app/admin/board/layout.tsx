import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Engineering Board | Chaos Dynasty",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function AdminBoardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}

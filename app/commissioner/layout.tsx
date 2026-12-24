import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Commissioner Controls | Chaos Dynasty",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function CommissionerLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}

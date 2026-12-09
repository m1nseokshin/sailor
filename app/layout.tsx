import type { Metadata, Viewport } from "next";
import { LanguageProvider } from "@/lib/i18n";
import { ObserverProvider } from "@/lib/observer";
import "./globals.css";

export const metadata: Metadata = {
  // 탭 제목은 사이트명 접미사 없이 페이지 이름만. 탭이 여러 개 열려 있을 때
  // "SAILOR — …"가 반복되면 앞부분이 다 잘려 구분이 안 된다.
  title: "Sailor",
  description:
    "손으로 밤하늘을 탐험하며 별자리와 천측 항법을 배우는 체험형 천문 교육 플랫폼. 항해사가 별로 길을 찾던 원리를, 지금 서 있는 자리의 실제 하늘에서 직접 찾아보며 익힙니다.",
};

export const viewport: Viewport = {
  themeColor: "#000000",
  // AR 라우트가 안전영역을 직접 다루려면 cover가 필수다
  viewportFit: "cover",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="flex min-h-dvh flex-col antialiased">
        <LanguageProvider>
          <ObserverProvider>{children}</ObserverProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}

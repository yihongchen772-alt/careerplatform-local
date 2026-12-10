"use client";

import { useId } from "react";

const BODY =
  "M1000 500L1000 668L998 721L996 760L993 791L989 818L984 840L979 861L972 879L964 895L956 910L946 923L935 935L923 946L910 956L895 964L879 972L861 979L840 984L818 989L791 993L760 996L721 998L668 1000L500 1000L332 1000L279 998L240 996L209 993L182 989L160 984L139 979L121 972L105 964L90 956L77 946L65 935L54 923L44 910L36 895L28 879L21 861L16 840L11 818L7 791L4 760L2 721L0 668L0 500L0 332L2 279L4 240L7 209L11 182L16 160L21 139L28 121L36 105L44 90L54 77L65 65L77 54L90 44L105 36L121 28L139 21L160 16L182 11L209 7L240 4L279 2L332 0L500 0L668 0L721 2L760 4L791 7L818 11L840 16L861 21L879 28L895 36L910 44L923 54L935 65L946 77L956 90L964 105L972 121L979 139L984 160L989 182L993 209L996 240L998 279L1000 332Z";
const ROSE = "M500 148L583 417L852 500L583 583L500 852L417 583L148 500L417 417Z";
const ROSE_SMALL = "M677 323L570 500L677 677L500 570L323 677L430 500L323 323L500 430Z";

/** The app icon (public/icon-source.svg) drawn crisp at sidebar size: the glass compass rose and its needle, without the shadows. */
export function BrandMark({ className }: { className?: string }) {
  const id = useId();
  const ref = (name: string) => `url(#${id}-${name})`;

  return (
    <svg viewBox="0 0 1000 1000" aria-hidden="true" className={className} role="presentation">
      <defs>
        <linearGradient id={`${id}-bg`} x1="150" y1="0" x2="850" y2="1000" gradientUnits="userSpaceOnUse">
          <stop stopColor="#4cc3ff" />
          <stop offset="0.42" stopColor="#2f6cf4" />
          <stop offset="1" stopColor="#2a36b6" />
        </linearGradient>
        <radialGradient id={`${id}-light`} cx="250" cy="60" r="760" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" stopOpacity="0.42" />
          <stop offset="0.62" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-rose`} x1="0" y1="150" x2="0" y2="850" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.18" />
        </linearGradient>
        <linearGradient id={`${id}-tail`} x1="430" y1="500" x2="570" y2="790" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a8fbee" />
          <stop offset="1" stopColor="#3cc4b6" />
        </linearGradient>
      </defs>
      <path d={BODY} fill={ref("bg")} />
      <path d={BODY} fill={ref("light")} />
      <path d={ROSE_SMALL} fill="#ffffff" fillOpacity="0.2" />
      <path d={ROSE} fill={ref("rose")} />
      <path d="M500 214L430 500L500 500Z" fill="#ffffff" />
      <path d="M500 214L570 500L500 500Z" fill="#cfdcff" />
      <path d="M500 786L430 500L570 500Z" fill={ref("tail")} />
      <circle cx="500" cy="500" r="34" fill="#ffffff" />
    </svg>
  );
}

// High-clarity inline SVG favicons (zero external network / CORS issues for PNG export)

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
}

function badgeIcon(bg: string, fg: string, content: string, rx = 8): string {
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
      `<rect width="32" height="32" rx="${rx}" fill="${bg}"/>` +
      `<g fill="${fg}">${content}</g>` +
      `</svg>`
  );
}

export const DEMO_ICONS = {
  github: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#181717"/>
      <path fill="#ffffff" fill-rule="evenodd" clip-rule="evenodd" d="M16 6.8c-5.1 0-9.2 4.1-9.2 9.2 0 4.1 2.6 7.5 6.3 8.7.5.1.6-.2.6-.4v-1.6c-2.6.6-3.1-1.1-3.1-1.1-.4-1.1-1-1.4-1-1.4-.9-.6.1-.6.1-.6.9.1 1.4 1 1.4 1 .8 1.4 2.2 1 2.7.8.1-.6.3-1 .6-1.3-2-.2-4.2-1-4.2-4.5 0-1 .4-1.8.9-2.5-.1-.2-.4-1.2.1-2.4 0 0 .8-.2 2.5.9.7-.2 1.5-.3 2.3-.3s1.6.1 2.3.3c1.8-1.2 2.5-.9 2.5-.9.5 1.3.2 2.2.1 2.4.6.6.9 1.5.9 2.5 0 3.5-2.1 4.3-4.2 4.5.3.3.6.8.6 1.7v2.5c0 .2.2.5.6.4 3.7-1.2 6.3-4.7 6.3-8.7 0-5.1-4.1-9.2-9.2-9.2z"/>
    </svg>`
  ),

  figma: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#1E1E1E"/>
      <path fill="#F24E1E" d="M12.5 6.5h3.5v6h-3.5a3 3 0 1 1 0-6z"/>
      <path fill="#FF7262" d="M16 6.5h3.5a3 3 0 1 1 0 6H16v-6z"/>
      <path fill="#A259FF" d="M12.5 12.5H16v6h-3.5a3 3 0 1 1 0-6z"/>
      <path fill="#1ABCFE" d="M19.5 12.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z"/>
      <path fill="#0ACF83" d="M12.5 18.5H16v3a3 3 0 1 1-3.5-3z"/>
    </svg>`
  ),

  notion: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#FFFFFF" stroke="#E5E5E5" stroke-width="1.5"/>
      <path fill="#191919" d="M9.8 9.2h3.4l5.8 9.3V9.2h3.2v13.6h-3.2l-6-9.5v9.5H9.8V9.2z"/>
    </svg>`
  ),

  chatgpt: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#10A37F"/>
      <g fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="16" cy="16" r="6.8"/>
        <path d="M16 9.2v13.6M10.1 12.6l11.8 6.8M21.9 12.6l-11.8 6.8"/>
      </g>
    </svg>`
  ),

  claude: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#D97757"/>
      <g stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round">
        <path d="M16 7.5v17M7.5 16h17M10 10l12 12M22 10L10 22"/>
      </g>
    </svg>`
  ),

  vercel: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#0A0A0A"/>
      <path fill="#FFFFFF" d="M16 8.5l8.5 14.5H7.5L16 8.5z"/>
    </svg>`
  ),

  linear: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#5E6AD2"/>
      <path fill="#FFFFFF" d="M8.5 18.6l4.9 4.9a8.5 8.5 0 0 1-4.9-4.9zm-.4-2.8l8.1 8.1a8.6 8.6 0 0 1-2 .3L7.8 17.8a8.6 8.6 0 0 1 .3-2zm1.1-2.5l9.5 9.5c.6-.3 1.1-.6 1.6-1L10.2 11.7c-.4.5-.7 1-1 1.6zm2.3-2.5l9.7 9.7a8.5 8.5 0 0 0-9.7-9.7z"/>
    </svg>`
  ),

  mdn: badgeIcon(
    '#1B1B1B',
    '#83D0F2',
    `<text x="16" y="21" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="11.5" font-weight="800">MDN</text>`
  ),

  cursor: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#18181B"/>
      <path fill="#FFFFFF" d="M10.5 7.8l12.4 7.7-6.1 1.4-2.9 6.3-3.4-15.4z"/>
    </svg>`
  ),

  huggingface: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#FFD21E"/>
      <circle cx="12.2" cy="14" r="1.8" fill="#1F1F1F"/>
      <circle cx="19.8" cy="14" r="1.8" fill="#1F1F1F"/>
      <path d="M11.5 19.2c1.2 2.1 7.8 2.1 9 0" fill="none" stroke="#1F1F1F" stroke-width="2" stroke-linecap="round"/>
    </svg>`
  ),

  tailwind: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#0F172A"/>
      <path fill="#38BDF8" d="M16 10.5c-2.8 0-4.5 1.4-5.2 4.2 1-1.4 2.2-1.9 3.6-1.6.8.2 1.3.8 1.9 1.4 1 1 2.1 2.2 4.6 2.2 2.8 0 4.5-1.4 5.2-4.2-1 1.4-2.2 1.9-3.6 1.6-.8-.2-1.3-.8-1.9-1.4-1-1-2.1-2.2-4.6-2.2zm-5.2 6.2c-2.8 0-4.5 1.4-5.2 4.2 1-1.4 2.2-1.9 3.6-1.6.8.2 1.3.8 1.9 1.4 1 1 2.1 2.2 4.6 2.2 2.8 0 4.5-1.4 5.2-4.2-1 1.4-2.2 1.9-3.6 1.6-.8-.2-1.3-.8-1.9-1.4-1-1-2.1-2.2-4.6-2.2z"/>
    </svg>`
  ),

  bilibili: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#FB7299"/>
      <rect x="7" y="11" width="18" height="12.5" rx="3.5" fill="none" stroke="#FFFFFF" stroke-width="2"/>
      <path d="M12 8.2l2.5 2.8M20 8.2L17.5 11" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>
      <path d="M12.2 15.5v3M19.8 15.5v3" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>
    </svg>`
  ),

  youtube: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#FF0033"/>
      <path fill="#FFFFFF" d="M13 11.2l8.5 4.8-8.5 4.8v-9.6z"/>
    </svg>`
  ),

  sspai: badgeIcon(
    '#D71A1B',
    '#FFFFFF',
    `<text x="16" y="21.5" text-anchor="middle" font-family="system-ui,sans-serif" font-size="14" font-weight="800">π</text>`
  ),

  jike: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#FFE411"/>
      <path fill="#1E1E1E" d="M18.6 8.5v10.2c0 3.3-2 5.3-5.2 5.3-1.4 0-2.6-.4-3.4-1l1.2-2.6c.5.4 1.1.6 1.8.6 1.4 0 2.1-.8 2.1-2.4V8.5h3.5z"/>
    </svg>`
  ),

  zhihu: badgeIcon(
    '#0066FF',
    '#FFFFFF',
    `<text x="16" y="21.5" text-anchor="middle" font-family="PingFang SC,system-ui,sans-serif" font-size="14" font-weight="700">知</text>`
  ),

  stackoverflow: svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#F48024"/>
      <path fill="#FFFFFF" d="M9.5 18.5h2v4h9v-4h2v6h-13v-6zm3 1.2h7v1.8h-7v-1.8zm.3-3l6.9 1.4.4-1.8-6.9-1.4-.4 1.8zm1-3l6.4 3 .8-1.6-6.4-3-.8 1.6zm2-2.8l5.4 4.5 1.2-1.4-5.4-4.5-1.2 1.4z"/>
    </svg>`
  ),

  ruanyifeng: badgeIcon(
    '#2563EB',
    '#FFFFFF',
    `<text x="16" y="21" text-anchor="middle" font-family="PingFang SC,system-ui,sans-serif" font-size="13" font-weight="700">周</text>`
  ),
};

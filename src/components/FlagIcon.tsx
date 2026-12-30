import { Fragment, type ReactNode } from 'react'
import {
  inferCountryCodeFromText,
  normalizeIsoCountryCode,
  tokenizeFlagRuns
} from '../utils/countryFlags'

export interface FlagIconProps {
  code?: string | null
  size?: 'xs' | 'sm' | 'md'
  className?: string
}

const SIZE_CLASSES: Record<NonNullable<FlagIconProps['size']>, string> = {
  xs: 'w-[14px] h-[10.5px]',
  sm: 'w-[16px] h-[12px]',
  md: 'w-[20px] h-[15px]'
}

// Compact declarative flag atlas (horizontal stripes, vertical stripes, Nordic crosses, cantons, emblems)
type AtlasSpec =
  | ['h2', string, string]
  | ['h3', string, string, string]
  | ['h3w', string, string, string] // 1:2:1 middle band (e.g. ES, LV)
  | ['v3', string, string, string]
  | ['cross', string, string, string?] // bg, outer, optional inner
  | ['tri', string, string, string] // h2 + left triangle
  | ['pband', string, string, string, string] // left hoist band + h3
  | ['dot', string, string] // bg + center disc

const FLAG_ATLAS: Record<string, AtlasSpec> = {
  // Horizontal bicolors
  PL: ['h2', '#FFFFFF', '#DC143C'],
  ID: ['h2', '#CE1126', '#FFFFFF'],
  MC: ['h2', '#CE1126', '#FFFFFF'],
  UA: ['h2', '#005BBB', '#FFD500'],
  SM: ['h2', '#FFFFFF', '#5EB6E4'],
  // Horizontal tricolors
  DE: ['h3', '#111111', '#DD0000', '#FFCE00'],
  NL: ['h3', '#AE1C28', '#FFFFFF', '#21468B'],
  RU: ['h3', '#FFFFFF', '#0039A6', '#D52B1E'],
  LU: ['h3', '#ED2939', '#FFFFFF', '#00A1DE'],
  AT: ['h3', '#ED2939', '#FFFFFF', '#ED2939'],
  HU: ['h3', '#CD2A3E', '#FFFFFF', '#436F4D'],
  BG: ['h3', '#FFFFFF', '#00966E', '#D62612'],
  EE: ['h3', '#0072CE', '#111111', '#FFFFFF'],
  LT: ['h3', '#FDB913', '#006A44', '#C1272D'],
  AM: ['h3', '#D90012', '#0033A0', '#F2A800'],
  AZ: ['h3', '#00B5E2', '#EF3340', '#509E2F'],
  BO: ['h3', '#D52B1E', '#F9E300', '#007934'],
  CO: ['h3w', '#FCD116', '#003893', '#CE1126'],
  EC: ['h3w', '#FFD100', '#034EA2', '#ED1C24'],
  VE: ['h3', '#FFCC00', '#00247D', '#CF142B'],
  GA: ['h3', '#009E60', '#FCD116', '#3A75C4'],
  GH: ['h3', '#CE1126', '#FCD116', '#006B3F'],
  SL: ['h3', '#1EB53A', '#FFFFFF', '#0072C6'],
  GM: ['h3', '#CE1126', '#0C1C8C', '#3A7728'],
  KE: ['h3', '#111111', '#BB0000', '#006600'],
  EG: ['h3', '#CE1126', '#FFFFFF', '#111111'],
  IQ: ['h3', '#CE1126', '#FFFFFF', '#111111'],
  SY: ['h3', '#007A3D', '#FFFFFF', '#111111'],
  YE: ['h3', '#CE1126', '#FFFFFF', '#111111'],
  IR: ['h3', '#239F40', '#FFFFFF', '#DA0000'],
  TJ: ['h3', '#CC0000', '#FFFFFF', '#006600'],
  TH: ['h3w', '#A51931', '#FFFFFF', '#2D2A4A'],
  CR: ['h3w', '#002B7F', '#CE1126', '#002B7F'],
  LV: ['h3w', '#9E3039', '#FFFFFF', '#9E3039'],
  ES: ['h3w', '#AA151B', '#F1BF00', '#AA151B'],
  AR: ['h3', '#74ACDF', '#FFFFFF', '#74ACDF'],
  PY: ['h3', '#D52B1E', '#FFFFFF', '#0038A8'],
  NI: ['h3', '#0067C6', '#FFFFFF', '#0067C6'],
  HN: ['h3', '#00BCE4', '#FFFFFF', '#00BCE4'],
  SV: ['h3', '#0F47AF', '#FFFFFF', '#0F47AF'],
  HR: ['h3', '#FF0000', '#FFFFFF', '#171796'],
  RS: ['h3', '#C6363C', '#0C4076', '#FFFFFF'],
  SI: ['h3', '#FFFFFF', '#005CE6', '#FF0000'],
  SK: ['h3', '#FFFFFF', '#0B4EA2', '#EE1C25'],
  UZ: ['h3', '#0099B5', '#FFFFFF', '#1EB53A'],
  BY: ['h3w', '#C8313E', '#C8313E', '#4AA657'],
  LA: ['h3w', '#CE1126', '#002868', '#CE1126'],
  MM: ['h3', '#FECB00', '#34B233', '#EA2839'],
  KH: ['h3w', '#032EA1', '#E00025', '#032EA1'],
  MU: ['h3', '#EA2839', '#1A206D', '#00A551'],
  MW: ['h3', '#111111', '#CE1126', '#339E35'],
  // Vertical tricolors
  FR: ['v3', '#0055A4', '#FFFFFF', '#EF4135'],
  IT: ['v3', '#009246', '#FFFFFF', '#CE2B37'],
  IE: ['v3', '#169B62', '#FFFFFF', '#FF883E'],
  BE: ['v3', '#111111', '#FDDA24', '#EF3340'],
  RO: ['v3', '#002B7F', '#FCD116', '#CE1126'],
  TD: ['v3', '#002664', '#FECB00', '#C60C30'],
  MD: ['v3', '#003DA5', '#FFD200', '#CC092F'],
  AD: ['v3', '#10069F', '#FEDD00', '#D50032'],
  CI: ['v3', '#F77F00', '#FFFFFF', '#009E60'],
  NG: ['v3', '#008751', '#FFFFFF', '#008751'],
  GN: ['v3', '#CE1126', '#FCD116', '#009460'],
  ML: ['v3', '#14B53A', '#FCD116', '#CE1126'],
  SN: ['v3', '#00853F', '#FDEF42', '#E31B23'],
  CM: ['v3', '#007A5E', '#CE1126', '#FCD116'],
  PE: ['v3', '#D91023', '#FFFFFF', '#D91023'],
  GT: ['v3', '#4997D0', '#FFFFFF', '#4997D0'],
  MN: ['v3', '#DA2032', '#0066B3', '#DA2032'],
  // Nordic crosses
  SE: ['cross', '#006AA7', '#FECC00'],
  FI: ['cross', '#FFFFFF', '#003580'],
  DK: ['cross', '#C60C30', '#FFFFFF'],
  NO: ['cross', '#BA0C2F', '#FFFFFF', '#00205B'],
  IS: ['cross', '#02529C', '#FFFFFF', '#DC1E35'],
  FO: ['cross', '#FFFFFF', '#005EB8', '#ED2939'],
  AX: ['cross', '#0053A5', '#FFCE00', '#D21034'],
  // Pan-Arab hoist band
  AE: ['pband', '#FF0000', '#00732F', '#FFFFFF', '#111111'],
  JO: ['pband', '#CE1126', '#111111', '#FFFFFF', '#007A3D'],
  KW: ['pband', '#111111', '#007A3D', '#FFFFFF', '#CE1126'],
  PS: ['pband', '#CE1126', '#111111', '#FFFFFF', '#007A3D'],
  SD: ['pband', '#007229', '#D21034', '#FFFFFF', '#111111'],
  OM: ['pband', '#DB161B', '#FFFFFF', '#DB161B', '#008000'],
  BH: ['pband', '#FFFFFF', '#CE1126', '#CE1126', '#CE1126'],
  QA: ['pband', '#FFFFFF', '#8D1B3D', '#8D1B3D', '#8D1B3D'],
  // Triangle hoist
  CZ: ['tri', '#FFFFFF', '#D7141A', '#11457E'],
  PH: ['tri', '#0038A8', '#CE1126', '#FFFFFF'],
  CU: ['tri', '#002A8F', '#FFFFFF', '#CF142B'],
  PR: ['tri', '#ED0000', '#FFFFFF', '#0050F0'],
  BS: ['tri', '#00778B', '#FFC72C', '#111111'],
  DJ: ['tri', '#6AB2E7', '#12AD2B', '#FFFFFF'],
  // Centered discs
  JP: ['dot', '#FFFFFF', '#BC002D'],
  BD: ['dot', '#006A4E', '#F42A41'],
  PW: ['dot', '#0099FF', '#FFDE00'],
  SA: ['dot', '#006C35', '#FFFFFF'],
  KZ: ['dot', '#00AFCA', '#FEC50C'],
  LK: ['dot', '#8D153A', '#FFBE29'],
  NP: ['dot', '#DC143C', '#003893'],
  PK: ['pband', '#FFFFFF', '#01411C', '#01411C', '#01411C'],
  CY: ['dot', '#FFFFFF', '#D57800'],
  MT: ['v3', '#FFFFFF', '#CF142B', '#CF142B'],
  BA: ['h2', '#002395', '#FECB00'],
  ME: ['dot', '#C40308', '#D4AF37'],
  AL: ['dot', '#E41E20', '#111111'],
  MK: ['dot', '#D20000', '#FFE600'],
  XK: ['dot', '#244AA5', '#D0A650'],
  GE: ['cross', '#FFFFFF', '#FF0000'],
  BN: ['h3w', '#F7E017', '#FFFFFF', '#111111'],
  TL: ['tri', '#DC241F', '#FFC726', '#111111'],
  DO: ['cross', '#002D62', '#FFFFFF', '#CE1126'],
  UY: ['h3', '#FFFFFF', '#0038A8', '#FFFFFF'],
  PA: ['h2', '#005293', '#D21034'],
  JM: ['cross', '#009B3A', '#FED100', '#111111'],
  MA: ['dot', '#C1272D', '#006233'],
  DZ: ['v3', '#006233', '#FFFFFF', '#D21034'],
  TN: ['dot', '#E70013', '#FFFFFF'],
  LY: ['h3w', '#E70013', '#111111', '#239E46'],
  ET: ['h3', '#078930', '#FCDD09', '#DA121A'],
  TZ: ['h3', '#1EB53A', '#FCD116', '#00A3DD'],
  UG: ['h3', '#111111', '#FCDC04', '#D90000'],
  AO: ['h2', '#CC092F', '#111111'],
  MZ: ['tri', '#007168', '#D21034', '#FCE100'],
  ZW: ['h3', '#319208', '#FFD200', '#DE2010'],
  NA: ['h3', '#003580', '#D21034', '#009543'],
  BW: ['h3w', '#6DA9D2', '#FFFFFF', '#111111'],
  ZM: ['dot', '#198A00', '#EF7D00'],
  RW: ['h3w', '#00A1DE', '#FAD201', '#20603D'],
  KG: ['dot', '#E8112D', '#FFEF00'],
  TM: ['pband', '#D22630', '#28AE60', '#28AE60', '#28AE60'],
  BT: ['h2', '#FF4E12', '#FFD520'],
  MV: ['dot', '#D21034', '#007E3A']
}

function renderAtlasSpec(spec: AtlasSpec): ReactNode {
  switch (spec[0]) {
    case 'h2':
      return (
        <>
          <rect width="24" height="9" fill={spec[1]} />
          <rect y="9" width="24" height="9" fill={spec[2]} />
        </>
      )
    case 'h3':
      return (
        <>
          <rect width="24" height="6" fill={spec[1]} />
          <rect y="6" width="24" height="6" fill={spec[2]} />
          <rect y="12" width="24" height="6" fill={spec[3]} />
        </>
      )
    case 'h3w':
      return (
        <>
          <rect width="24" height="4.5" fill={spec[1]} />
          <rect y="4.5" width="24" height="9" fill={spec[2]} />
          <rect y="13.5" width="24" height="4.5" fill={spec[3]} />
        </>
      )
    case 'v3':
      return (
        <>
          <rect width="8" height="18" fill={spec[1]} />
          <rect x="8" width="8" height="18" fill={spec[2]} />
          <rect x="16" width="8" height="18" fill={spec[3]} />
        </>
      )
    case 'cross':
      return (
        <>
          <rect width="24" height="18" fill={spec[1]} />
          <path d="M8.5 0v18M0 9h24" stroke={spec[2]} strokeWidth={spec[3] ? '4.2' : '3.2'} />
          {spec[3] && <path d="M8.5 0v18M0 9h24" stroke={spec[3]} strokeWidth="2.1" />}
        </>
      )
    case 'tri':
      return (
        <>
          <rect width="24" height="9" fill={spec[1]} />
          <rect y="9" width="24" height="9" fill={spec[2]} />
          <polygon points="0,0 11,9 0,18" fill={spec[3]} />
        </>
      )
    case 'pband':
      return (
        <>
          <rect width="24" height="6" fill={spec[2]} />
          <rect y="6" width="24" height="6" fill={spec[3]} />
          <rect y="12" width="24" height="6" fill={spec[4]} />
          <rect width="6.5" height="18" fill={spec[1]} />
        </>
      )
    case 'dot':
      return (
        <>
          <rect width="24" height="18" fill={spec[1]} />
          <circle cx="12" cy="9" r="4.4" fill={spec[2]} />
        </>
      )
  }
}

function renderFlagArtwork(code: string): ReactNode {
  switch (code) {
    case 'HK':
      return (
        <>
          <rect width="24" height="18" fill="#DE2910" />
          <g fill="#FFFFFF" transform="translate(12 9)">
            <circle r="1.4" cy="-3.3" />
            <circle r="1.4" cx="3.1" cy="-1.0" />
            <circle r="1.4" cx="1.9" cy="2.7" />
            <circle r="1.4" cx="-1.9" cy="2.7" />
            <circle r="1.4" cx="-3.1" cy="-1.0" />
            <circle r="1.3" fill="#DE2910" />
          </g>
        </>
      )
    case 'MO':
      return (
        <>
          <rect width="24" height="18" fill="#00785E" />
          <circle cx="12" cy="9.5" r="3.4" fill="#FFFFFF" />
          <path d="M8.4 12.2h7.2" stroke="#FFFFFF" strokeWidth="1" />
          <circle cx="12" cy="4.2" r="0.9" fill="#FFDE00" />
        </>
      )
    case 'TW':
      return (
        <>
          <rect width="24" height="18" fill="#FE0000" />
          <rect width="12" height="9" fill="#000095" />
          <circle cx="6" cy="4.5" r="2.2" fill="#FFFFFF" />
        </>
      )
    case 'CN':
      return (
        <>
          <rect width="24" height="18" fill="#DE2910" />
          <polygon points="4.5,2.6 5.2,4.7 7.4,4.7 5.6,6 6.3,8.1 4.5,6.8 2.7,8.1 3.4,6 1.6,4.7 3.8,4.7" fill="#FFDE00" />
          <circle cx="9.2" cy="2.8" r="0.6" fill="#FFDE00" />
          <circle cx="10.8" cy="4.4" r="0.6" fill="#FFDE00" />
          <circle cx="10.8" cy="6.6" r="0.6" fill="#FFDE00" />
          <circle cx="9.2" cy="8.1" r="0.6" fill="#FFDE00" />
        </>
      )
    case 'SG':
      return (
        <>
          <rect width="24" height="9" fill="#EF3340" />
          <rect y="9" width="24" height="9" fill="#FFFFFF" />
          <circle cx="6.2" cy="4.5" r="2.8" fill="#FFFFFF" />
          <circle cx="7.4" cy="4.5" r="2.35" fill="#EF3340" />
          <circle cx="8.2" cy="3.1" r="0.55" fill="#FFFFFF" />
          <circle cx="9.8" cy="3.8" r="0.55" fill="#FFFFFF" />
          <circle cx="9.4" cy="5.6" r="0.55" fill="#FFFFFF" />
          <circle cx="7.7" cy="5.9" r="0.55" fill="#FFFFFF" />
        </>
      )
    case 'KR':
      return (
        <>
          <rect width="24" height="18" fill="#FFFFFF" />
          <circle cx="12" cy="9" r="4.1" fill="#CD2E3A" />
          <path d="M7.9 9a4.1 4.1 0 0 0 8.2 0 2.05 2.05 0 0 0-4.1 0 2.05 2.05 0 0 1-4.1 0z" fill="#0047A0" />
          <path d="M4 4.2l2.4-1.6M4.8 5.4l2.4-1.6M17.6 14.4l2.4-1.6M16.8 13.2l2.4-1.6" stroke="#111827" strokeWidth="1" />
        </>
      )
    case 'US':
      return (
        <>
          <rect width="24" height="18" fill="#FFFFFF" />
          <path d="M0 0h24v2H0zM0 4h24v2H0zM0 8h24v2H0zM0 12h24v2H0zM0 16h24v2H0z" fill="#B22234" />
          <rect width="11" height="10" fill="#3C3B6E" />
          <g fill="#FFFFFF">
            <circle cx="2.3" cy="2.2" r="0.6" />
            <circle cx="5.5" cy="2.2" r="0.6" />
            <circle cx="8.7" cy="2.2" r="0.6" />
            <circle cx="3.9" cy="4.8" r="0.6" />
            <circle cx="7.1" cy="4.8" r="0.6" />
            <circle cx="2.3" cy="7.4" r="0.6" />
            <circle cx="5.5" cy="7.4" r="0.6" />
            <circle cx="8.7" cy="7.4" r="0.6" />
          </g>
        </>
      )
    case 'GB':
      return (
        <>
          <rect width="24" height="18" fill="#012169" />
          <path d="M0 0l24 18M24 0L0 18" stroke="#FFFFFF" strokeWidth="3.2" />
          <path d="M0 0l24 18M24 0L0 18" stroke="#C8102E" strokeWidth="1.5" />
          <path d="M12 0v18M0 9h24" stroke="#FFFFFF" strokeWidth="5" />
          <path d="M12 0v18M0 9h24" stroke="#C8102E" strokeWidth="3" />
        </>
      )
    case 'CA':
      return (
        <>
          <rect width="24" height="18" fill="#FFFFFF" />
          <rect width="5.8" height="18" fill="#FF0000" />
          <rect x="18.2" width="5.8" height="18" fill="#FF0000" />
          <path d="M12 4l1.1 2.5 2.4-.5-1.1 2.1 2 1.2-2.2.8.3 1.9h-1.8v2.2h-1.4V12H9.5l.3-1.9-2.2-.8 2-1.2-1.1-2.1 2.4.5z" fill="#FF0000" />
        </>
      )
    case 'PT':
      return (
        <>
          <rect width="9" height="18" fill="#006600" />
          <rect x="9" width="15" height="18" fill="#FF0000" />
          <circle cx="9" cy="9" r="3" fill="#FFCC00" />
        </>
      )
    case 'IN':
      return (
        <>
          <rect width="24" height="6" fill="#FF9933" />
          <rect y="6" width="24" height="6" fill="#FFFFFF" />
          <rect y="12" width="24" height="6" fill="#138808" />
          <circle cx="12" cy="9" r="1.9" fill="none" stroke="#000080" strokeWidth="0.9" />
        </>
      )
    case 'CH':
      return (
        <>
          <rect width="24" height="18" fill="#FF0000" />
          <rect x="10.2" y="3.5" width="3.6" height="11" fill="#FFFFFF" />
          <rect x="6.5" y="7.2" width="11" height="3.6" fill="#FFFFFF" />
        </>
      )
    case 'AU':
    case 'NZ':
      return (
        <>
          <rect width="24" height="18" fill="#012169" />
          <path d="M0 0l12 9M12 0L0 9" stroke="#FFFFFF" strokeWidth="1.8" />
          <path d="M6 0v9M0 4.5h12" stroke="#FFFFFF" strokeWidth="2.6" />
          <path d="M6 0v9M0 4.5h12" stroke="#C8102E" strokeWidth="1.4" />
          <circle cx="17.5" cy="5" r="1" fill={code === 'NZ' ? '#C8102E' : '#FFFFFF'} />
          <circle cx="20.5" cy="8.5" r="0.9" fill={code === 'NZ' ? '#C8102E' : '#FFFFFF'} />
          <circle cx="18" cy="13" r="1" fill={code === 'NZ' ? '#C8102E' : '#FFFFFF'} />
          <circle cx="6" cy="13.2" r="1.4" fill="#FFFFFF" />
        </>
      )
    case 'BR':
      return (
        <>
          <rect width="24" height="18" fill="#009739" />
          <polygon points="12,2.5 21.5,9 12,15.5 2.5,9" fill="#FEDD00" />
          <circle cx="12" cy="9" r="3.4" fill="#012169" />
        </>
      )
    case 'CL':
      return (
        <>
          <rect width="24" height="9" fill="#FFFFFF" />
          <rect y="9" width="24" height="9" fill="#D52B1E" />
          <rect width="9" height="9" fill="#0039A6" />
          <circle cx="4.5" cy="4.5" r="2" fill="#FFFFFF" />
        </>
      )
    case 'MX':
      return (
        <>
          <rect width="8" height="18" fill="#006847" />
          <rect x="8" width="8" height="18" fill="#FFFFFF" />
          <rect x="16" width="8" height="18" fill="#CE1126" />
          <circle cx="12" cy="9" r="1.7" fill="#8B5A2B" />
        </>
      )
    case 'TR':
      return (
        <>
          <rect width="24" height="18" fill="#E30A17" />
          <circle cx="10" cy="9" r="4.1" fill="#FFFFFF" />
          <circle cx="11.2" cy="9" r="3.3" fill="#E30A17" />
          <polygon points="15.2,9 17.5,8.2 16.2,10.2 16.2,7.8 17.5,9.8" fill="#FFFFFF" />
        </>
      )
    case 'MY':
      return (
        <>
          <rect width="24" height="18" fill="#FFFFFF" />
          <path d="M0 0h24v2H0zM0 4h24v2H0zM0 8h24v2H0zM0 12h24v2H0zM0 16h24v2H0z" fill="#CC0001" />
          <rect width="12" height="10" fill="#010066" />
          <circle cx="5.2" cy="5" r="2.7" fill="#FFCC00" />
          <circle cx="6.2" cy="5" r="2.2" fill="#010066" />
          <circle cx="8.6" cy="5" r="1.2" fill="#FFCC00" />
        </>
      )
    case 'VN':
      return (
        <>
          <rect width="24" height="18" fill="#DA251D" />
          <polygon points="12,3.5 13.5,8.1 18.3,8.1 14.4,10.9 15.9,15.4 12,12.6 8.1,15.4 9.6,10.9 5.7,8.1 10.5,8.1" fill="#FFFF00" />
        </>
      )
    case 'IL':
      return (
        <>
          <rect width="24" height="18" fill="#FFFFFF" />
          <rect y="2" width="24" height="2.4" fill="#0038B8" />
          <rect y="13.6" width="24" height="2.4" fill="#0038B8" />
          <polygon points="12,5.4 15.2,10.8 8.8,10.8" fill="none" stroke="#0038B8" strokeWidth="1" />
          <polygon points="12,12.6 15.2,7.2 8.8,7.2" fill="none" stroke="#0038B8" strokeWidth="1" />
        </>
      )
    case 'ZA':
      return (
        <>
          <rect width="24" height="9" fill="#E03C31" />
          <rect y="9" width="24" height="9" fill="#001489" />
          <path d="M0 0l10 9-10 9" fill="#111111" stroke="#FFB81C" strokeWidth="1.6" />
          <path d="M0 0l10 9h14M0 18l10-9" fill="none" stroke="#007749" strokeWidth="2.8" />
        </>
      )
    case 'GR':
      return (
        <>
          <rect width="24" height="18" fill="#FFFFFF" />
          <path d="M0 0h24v2H0zM0 4h24v2H0zM0 8h24v2H0zM0 12h24v2H0zM0 16h24v2H0z" fill="#0D5EAF" />
          <rect width="10" height="10" fill="#0D5EAF" />
          <path d="M5 0v10M0 5h10" stroke="#FFFFFF" strokeWidth="2" />
        </>
      )
    case 'EU':
      return (
        <>
          <rect width="24" height="18" fill="#003399" />
          <circle cx="12" cy="9" r="5" fill="none" stroke="#FFCC00" strokeWidth="1.3" strokeDasharray="1.4 1.8" />
        </>
      )
    case 'UN':
      return (
        <>
          <rect width="24" height="18" fill="#4B92DB" />
          <circle cx="12" cy="9" r="4.8" fill="none" stroke="#FFFFFF" strokeWidth="1.2" />
          <circle cx="12" cy="9" r="2.2" fill="none" stroke="#FFFFFF" strokeWidth="0.9" />
        </>
      )
    default: {
      const spec = FLAG_ATLAS[code]
      if (spec) return renderAtlasSpec(spec)
      // Adaptive miniature geometric emblem fallback for remaining rare ISO-3166 codes (zero <text> nodes)
      const h1 = ((code.charCodeAt(0) - 65) * 37 + (code.charCodeAt(1) - 65) * 17) % 360
      const h2 = (h1 + 140) % 360
      const mode = (code.charCodeAt(0) + code.charCodeAt(1)) % 3
      if (mode === 0) {
        return (
          <>
            <rect width="24" height="6" fill={`hsl(${h1}, 62%, 44%)`} />
            <rect y="6" width="24" height="6" fill="#F4F4F5" />
            <rect y="12" width="24" height="6" fill={`hsl(${h2}, 58%, 38%)`} />
            <circle cx="12" cy="9" r="2.4" fill={`hsl(${h1}, 62%, 44%)`} />
          </>
        )
      }
      if (mode === 1) {
        return (
          <>
            <rect width="8" height="18" fill={`hsl(${h1}, 60%, 40%)`} />
            <rect x="8" width="8" height="18" fill="#F4F4F5" />
            <rect x="16" width="8" height="18" fill={`hsl(${h2}, 56%, 42%)`} />
          </>
        )
      }
      return (
        <>
          <rect width="24" height="9" fill={`hsl(${h1}, 58%, 42%)`} />
          <rect y="9" width="24" height="9" fill={`hsl(${h2}, 54%, 38%)`} />
          <polygon points="0,0 10.5,9 0,18" fill="#F4F4F5" opacity="0.92" />
          <circle cx="3.6" cy="9" r="1.4" fill={`hsl(${h1}, 65%, 42%)`} />
        </>
      )
    }
  }
}

export function FlagIcon({ code, size = 'sm', className = '' }: FlagIconProps) {
  const iso = normalizeIsoCountryCode(code)
  const sizeCls = SIZE_CLASSES[size]
  if (!iso) {
    return (
      <svg
        viewBox="0 0 24 18"
        aria-hidden="true"
        className={`inline-block shrink-0 rounded-[2px] border border-black/10 dark:border-white/15 align-[-1px] ${sizeCls} ${className}`}
      >
        <rect width="24" height="18" fill="var(--surface-2)" />
        <circle cx="12" cy="9" r="5.5" fill="none" stroke="var(--muted)" strokeWidth="1.2" />
        <ellipse cx="12" cy="9" rx="2.6" ry="5.5" fill="none" stroke="var(--muted)" strokeWidth="1" />
        <path d="M6.5 9h11" stroke="var(--muted)" strokeWidth="1" />
      </svg>
    )
  }

  return (
    <svg
      viewBox="0 0 24 18"
      aria-hidden="true"
      data-flag-code={iso}
      className={`inline-block shrink-0 rounded-[2px] ring-1 ring-inset ring-black/12 dark:ring-white/18 align-[-1px] ${sizeCls} ${className}`}
    >
      {renderFlagArtwork(iso)}
    </svg>
  )
}

export interface FlagTextProps {
  text: string
  inferMissingFlag?: boolean
  size?: FlagIconProps['size']
  className?: string
}

export function FlagText({
  text,
  inferMissingFlag = false,
  size = 'sm',
  className = ''
}: FlagTextProps) {
  if (!text) return null
  const tokens = tokenizeFlagRuns(text)
  const hasFlagToken = tokens.some((t) => t.type === 'flag')

  if (hasFlagToken) {
    const shouldTruncate = /\btruncate\b/.test(className)
    return (
      <span className={`inline-flex items-center gap-[3px] min-w-0 max-w-full ${className}`}>
        {tokens.map((tok, idx) =>
          tok.type === 'flag' ? (
            <FlagIcon key={`f-${idx}-${tok.code}`} code={tok.code} size={size} />
          ) : shouldTruncate ? (
            <span key={`t-${idx}`} className="truncate min-w-0">
              {tok.value}
            </span>
          ) : (
            <Fragment key={`t-${idx}`}>{tok.value}</Fragment>
          )
        )}
      </span>
    )
  }

  if (inferMissingFlag) {
    const inferred = inferCountryCodeFromText(text)
    if (inferred) {
      return (
        <span className={`inline-flex items-center gap-1 min-w-0 max-w-full ${className}`}>
          <FlagIcon code={inferred} size={size} />
          <span className="truncate">{text}</span>
        </span>
      )
    }
  }

  return className ? <span className={className}>{text}</span> : <>{text}</>
}

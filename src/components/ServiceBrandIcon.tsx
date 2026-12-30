import { useEffect, useId, useState } from 'react'
import { isSafePublicHttpUrl } from '../types/sparklex'

export interface ServiceBrandIconProps {
  serviceId?: string | null
  label?: string | null
  iconUrl?: string | null
  size?: 'xs' | 'sm' | 'md'
  className?: string
}

const SIZE_MAP = {
  xs: { px: 14, cls: 'w-3.5 h-3.5 text-[9px]' },
  sm: { px: 16, cls: 'w-4 h-4 text-[10px]' },
  md: { px: 20, cls: 'w-5 h-5 text-[11px]' }
} as const

function resolveKnownId(serviceId?: string | null, label?: string | null): string {
  const id = (serviceId ?? '').trim().toLowerCase()
  if (id) return id
  const name = (label ?? '').trim().toLowerCase()
  if (name.includes('openai') || name.includes('chatgpt')) return 'chatgpt'
  if (name.includes('claude')) return 'claude'
  if (name.includes('gemini')) return 'gemini'
  if (name.includes('cursor')) return 'cursor'
  if (name.includes('grok')) return 'grok'
  if (name.includes('github')) return 'github'
  if (name.includes('google')) return 'google'
  if (name.includes('cloudflare')) return 'cloudflare'
  if (name.includes('youtube')) return 'youtube'
  if (name.includes('netflix')) return 'netflix'
  if (name.includes('disney')) return 'disney'
  if (name.includes('tiktok')) return 'tiktok'
  if (name.includes('spotify')) return 'spotify'
  if (name.includes('baidu') || name.includes('百度')) return 'baidu'
  return ''
}

function renderBuiltinBrandSvg(id: string, cls: string, geminiGradId: string) {
  switch (id) {
    case 'chatgpt':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#10A37F" />
          <g transform="translate(3.6 3.6) scale(0.7)">
            <path
              fill="#fff"
              d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364l2.0201-1.1638a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"
            />
          </g>
        </svg>
      )
    case 'claude':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#D97757" />
          <g transform="translate(3.4 3.4) scale(0.716)">
            <path
              fill="#fff"
              d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 0 1-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
            />
          </g>
        </svg>
      )
    case 'gemini':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <defs>
            <linearGradient id={geminiGradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1BA1E3" />
              <stop offset="38%" stopColor="#5489D6" />
              <stop offset="72%" stopColor="#9B72CB" />
              <stop offset="100%" stopColor="#D96570" />
            </linearGradient>
          </defs>
          <rect width="24" height="24" rx="6" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1" />
          <path
            d="M12 3.2C12.38 7.82 16.18 11.62 20.8 12C16.18 12.38 12.38 16.18 12 20.8C11.62 16.18 7.82 12.38 3.2 12C7.82 11.62 11.62 7.82 12 3.2Z"
            fill={`url(#${geminiGradId})`}
          />
        </svg>
      )
    case 'cursor':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#111827" />
          <path d="M12 4.8 18.5 8.5v7L12 19.2l-6.5-3.7v-7L12 4.8Z" fill="#fff" fillOpacity="0.16" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="m12 4.8 6.5 3.7L12 12.2 5.5 8.5 12 4.8Z" fill="#fff" />
          <path d="M12 12.2v7" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )
    case 'grok':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#0B0F19" />
          <path d="M16.6 7.4a5.9 5.9 0 1 0 .55 7.65" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
          <path d="M6.8 17.2 17.2 6.8" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      )
    case 'github':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#24292F" />
          <path
            d="M12 5a7 7 0 0 0-2.21 13.64c.35.06.48-.15.48-.34v-1.2c-1.95.42-2.36-.94-2.36-.94-.32-.81-.78-1.03-.78-1.03-.64-.43.05-.42.05-.42.7.05 1.07.72 1.07.72.63 1.07 1.65.76 2.05.58.06-.45.24-.76.44-.94-1.56-.18-3.2-.78-3.2-3.47 0-.77.28-1.4.72-1.89-.07-.18-.31-.89.07-1.86 0 0 .59-.19 1.92.72a6.65 6.65 0 0 1 3.5 0c1.33-.91 1.92-.72 1.92-.72.38.97.14 1.68.07 1.86.45.49.72 1.12.72 1.89 0 2.7-1.64 3.29-3.21 3.47.25.22.48.65.48 1.31v1.94c0 .19.13.41.48.34A7 7 0 0 0 12 5Z"
            fill="#fff"
          />
        </svg>
      )
    case 'google':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#fff" stroke="#E2E8F0" strokeWidth="1" />
          <path d="M18.4 12.2c0-.46-.04-.9-.12-1.32H12v2.52h3.6a3.08 3.08 0 0 1-1.34 2.02v1.67h2.16c1.27-1.16 1.98-2.88 1.98-4.89Z" fill="#4285F4" />
          <path d="M12 18.75c1.8 0 3.3-.6 4.4-1.62l-2.16-1.67c-.6.4-1.35.64-2.24.64-1.72 0-3.18-1.16-3.7-2.72H6.07v1.72A6.75 6.75 0 0 0 12 18.75Z" fill="#34A853" />
          <path d="M8.3 13.38a4.05 4.05 0 0 1 0-2.76V8.9H6.07a6.75 6.75 0 0 0 0 6.2l2.23-1.72Z" fill="#FBBC05" />
          <path d="M12 7.9c.98 0 1.85.34 2.54 1l1.9-1.9A6.45 6.45 0 0 0 12 5.25 6.75 6.75 0 0 0 6.07 8.9l2.23 1.72C8.82 9.06 10.28 7.9 12 7.9Z" fill="#EA4335" />
        </svg>
      )
    case 'cloudflare':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#F38020" />
          <path d="M7.5 16h9.6a2.3 2.3 0 0 0 .2-4.58 3.6 3.6 0 0 0-6.85-1.08A2.8 2.8 0 0 0 7.5 16Z" fill="#fff" />
        </svg>
      )
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#FF0000" />
          <path d="m10 8.2 6.5 3.8-6.5 3.8V8.2Z" fill="#fff" />
        </svg>
      )
    case 'netflix':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#141414" />
          <path d="M8.2 6h2.6l5 12h-2.6l-5-12Z" fill="#E50914" />
          <rect x="8.2" y="6" width="2.4" height="12" fill="#B20710" />
          <rect x="13.4" y="6" width="2.4" height="12" fill="#B20710" />
        </svg>
      )
    case 'disney':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#113CCF" />
          <path d="M6.8 11.2a6.4 6.4 0 0 1 10.6-1.4" fill="none" stroke="#8FB8FF" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M9.2 9.5v8.2h2.8a3.8 3.8 0 0 0 0-7.6H9.2Z" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      )
    case 'tiktok':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#0F0F12" />
          <path d="M14.2 6v8.1a2.7 2.7 0 1 1-2.1-2.64" fill="none" stroke="#25F4EE" strokeWidth="2" strokeLinecap="round" />
          <path d="M14.7 6.3a3.6 3.6 0 0 0 3.1 2.7" fill="none" stroke="#FE2C55" strokeWidth="2" strokeLinecap="round" />
          <path d="M13.6 6v8.3a2.7 2.7 0 1 1-2.1-2.64" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )
    case 'spotify':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#1DB954" />
          <path d="M7.2 9.8c3.2-.9 6.8-.6 9.6.8M7.9 12.8c2.6-.7 5.5-.5 7.8.7M8.7 15.7c2-.5 4.2-.3 6 .6" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      )
    case 'baidu':
      return (
        <svg viewBox="0 0 24 24" className={cls} aria-hidden="true">
          <rect width="24" height="24" rx="6" fill="#2932E1" />
          <circle cx="8.2" cy="9.2" r="1.45" fill="#fff" />
          <circle cx="10.8" cy="7.1" r="1.45" fill="#fff" />
          <circle cx="13.8" cy="7.2" r="1.45" fill="#fff" />
          <circle cx="16.1" cy="9.5" r="1.45" fill="#fff" />
          <path d="M8.8 14.3c0-1.9 1.4-3.3 3.2-3.3s3.2 1.4 3.2 3.3c0 1.6-1 2.7-2.2 2.7-.5 0-.8-.2-1-.2s-.5.2-1 .2c-1.2 0-2.2-1.1-2.2-2.7Z" fill="#fff" />
        </svg>
      )
    default:
      return null
  }
}

export function ServiceBrandIcon({
  serviceId,
  label,
  iconUrl,
  size = 'sm',
  className = ''
}: ServiceBrandIconProps) {
  const safeUrl = iconUrl ? isSafePublicHttpUrl(iconUrl) : null
  const geminiGradId = `sx-brand-gemini-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
  }, [safeUrl])

  const dim = SIZE_MAP[size]
  const resolvedId = resolveKnownId(serviceId, label)

  if (safeUrl && !imgFailed) {
    return (
      <img
        src={safeUrl}
        alt=""
        width={dim.px}
        height={dim.px}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${dim.cls} rounded-[5px] object-cover shrink-0 border border-black/10 bg-[var(--surface-solid)] ${className}`}
      />
    )
  }

  const builtIn = resolvedId
    ? renderBuiltinBrandSvg(resolvedId, `${dim.cls} shrink-0 ${className}`, geminiGradId)
    : null
  if (builtIn) return builtIn

  const initial = ((label ?? serviceId ?? '?').trim().charAt(0) || '?').toUpperCase()
  return (
    <span
      aria-hidden="true"
      className={`${dim.cls} rounded-[5px] bg-[var(--brand-soft)] text-[var(--brand-text)] border border-[var(--brand-line)] font-semibold inline-flex items-center justify-center shrink-0 leading-none ${className}`}
    >
      {initial}
    </span>
  )
}

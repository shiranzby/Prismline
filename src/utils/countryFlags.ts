const ISO_ALPHA2_CODES: readonly string[] = [
  'AD','AE','AF','AG','AI','AL','AM','AO','AQ','AR','AS','AT','AU','AW','AX','AZ',
  'BA','BB','BD','BE','BF','BG','BH','BI','BJ','BL','BM','BN','BO','BQ','BR','BS',
  'BT','BV','BW','BY','BZ','CA','CC','CD','CF','CG','CH','CI','CK','CL','CM','CN',
  'CO','CR','CU','CV','CW','CX','CY','CZ','DE','DJ','DK','DM','DO','DZ','EC','EE',
  'EG','EH','ER','ES','ET','EU','FI','FJ','FK','FM','FO','FR','GA','GB','GD','GE',
  'GF','GG','GH','GI','GL','GM','GN','GP','GQ','GR','GS','GT','GU','GW','GY','HK',
  'HM','HN','HR','HT','HU','ID','IE','IL','IM','IN','IO','IQ','IR','IS','IT','JE',
  'JM','JO','JP','KE','KG','KH','KI','KM','KN','KP','KR','KW','KY','KZ','LA','LB',
  'LC','LI','LK','LR','LS','LT','LU','LV','LY','MA','MC','MD','ME','MF','MG','MH',
  'MK','ML','MM','MN','MO','MP','MQ','MR','MS','MT','MU','MV','MW','MX','MY','MZ',
  'NA','NC','NE','NF','NG','NI','NL','NO','NP','NR','NU','NZ','OM','PA','PE','PF',
  'PG','PH','PK','PL','PM','PN','PR','PS','PT','PW','PY','QA','RE','RO','RS','RU',
  'RW','SA','SB','SC','SD','SE','SG','SH','SI','SJ','SK','SL','SM','SN','SO','SR',
  'SS','ST','SV','SX','SY','SZ','TC','TD','TF','TG','TH','TJ','TK','TL','TM','TN',
  'TO','TR','TT','TV','TW','TZ','UA','UG','UM','UN','US','UY','UZ','VA','VC','VE',
  'VG','VI','VN','VU','WF','WS','XK','YE','YT','ZA','ZM','ZW'
]

export const KNOWN_FLAG_ISO_CODES = new Set<string>(ISO_ALPHA2_CODES)

const SKIP_EXACT = new Set([
  'AUTO', 'DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE', 'GLOBAL', 'PROXY'
])

const LEADING_CODE_RE = /^[\s[(（]*([A-Z]{2})(?:[\s|_\-·•:：/\]）)])/
const UPPERCASE_ISO_TOKEN_RE = /(?:^|[\s|_\-·•:：/\[(（])([A-Z]{2})(?=$|[\s|_\-·•:：/\])）0-9])/g
const AMBIGUOUS_EN_PREFIX = new Set([
  'IN', 'NO', 'IT', 'IS', 'AT', 'BE', 'AR', 'CL', 'CH', 'ID', 'MY',
  'AM', 'AS', 'BY', 'DO', 'GO', 'HE', 'HI', 'IF', 'ME', 'OF', 'ON', 'OR', 'SO', 'TO', 'TV', 'UP', 'AI'
])

const KEYWORD_COUNTRY_RULES: ReadonlyArray<[RegExp, string]> = [
  [/香港|hong\s*kong|\bhkg\b/i, 'HK'],
  [/台湾|台北|高雄|台中|新竹|taiwan|taipei|\btpe\b/i, 'TW'],
  [/澳门|澳門|macau|macao/i, 'MO'],
  [/新加坡|狮城|singapore|\bsin\b/i, 'SG'],
  [/日本|东京|東京|大阪|名古屋|福冈|横滨|札幌|japan|tokyo|osaka|\bnrt\b|\bhnd\b/i, 'JP'],
  [/韩国|韓國|首尔|釜山|仁川|korea|seoul|\bicn\b/i, 'KR'],
  [/美国|美國|圣何塞|洛杉矶|西雅图|硅谷|俄勒冈|爱荷华|南卡|纽约|达拉斯|芝加哥|凤凰城|迈阿密|亚特兰大|弗吉尼亚|华盛顿|休斯顿|波士顿|美西|美东|united\s*states|san\s*jose|los\s*angeles|seattle|oregon|iowa|new\s*york|dallas|chicago|miami|ashburn|atlanta|phoenix|\busa\b/i, 'US'],
  [/英国|英國|伦敦|曼彻斯特|爱丁堡|united\s*kingdom|britain|london|\blhr\b/i, 'GB'],
  [/德国|德國|法兰克福|慕尼黑|柏林|汉堡|germany|frankfurt|munich|berlin|\bfra\b/i, 'DE'],
  [/法国|法國|巴黎|马赛|里昂|\bfrance\b|\bparis\b/i, 'FR'],
  [/荷兰|荷蘭|阿姆斯特丹|鹿特丹|netherlands|amsterdam|\bams\b/i, 'NL'],
  [/俄罗斯|俄羅斯|莫斯科|圣彼得堡|russia|moscow/i, 'RU'],
  [/白俄罗斯|明斯克|belarus|minsk/i, 'BY'],
  [/印度尼西亚|印尼|雅加达|巴厘岛|indonesia|jakarta/i, 'ID'],
  [/印度|孟买|新德里|班加罗尔|金奈|\bindia\b|\bmumbai\b|bangalore/i, 'IN'],
  [/巴基斯坦|卡拉奇|伊斯兰堡|pakistan|karachi/i, 'PK'],
  [/孟加拉|达卡|bangladesh|dhaka/i, 'BD'],
  [/斯里兰卡|科伦坡|sri\s*lanka|colombo/i, 'LK'],
  [/尼泊尔|加德满都|nepal|kathmandu/i, 'NP'],
  [/澳大利亚|澳洲|悉尼|墨尔本|布里斯班|珀斯|australia|sydney|melbourne/i, 'AU'],
  [/新西兰|紐西蘭|奥克兰|new\s*zealand|auckland/i, 'NZ'],
  [/加拿大|多伦多|温哥华|蒙特利尔|canada|toronto|vancouver|montreal/i, 'CA'],
  [/土耳其|伊斯坦布尔|安卡拉|turkey|türkiye|istanbul/i, 'TR'],
  [/马来西亚|馬來西亞|吉隆坡|槟城|malaysia|kuala\s*lumpur/i, 'MY'],
  [/泰国|泰國|曼谷|清迈|thailand|bangkok/i, 'TH'],
  [/越南|胡志明|河内|岘港|vietnam|hanoi|ho\s*chi\s*minh/i, 'VN'],
  [/菲律宾|菲律賓|马尼拉|宿务|philippines|manila/i, 'PH'],
  [/柬埔寨|金边|cambodia|phnom\s*penh/i, 'KH'],
  [/老挝|万象|laos|vientiane/i, 'LA'],
  [/缅甸|仰光|myanmar|yangon/i, 'MM'],
  [/文莱|brunei/i, 'BN'],
  [/蒙古|乌兰巴托|mongolia|ulaanbaatar/i, 'MN'],
  [/哈萨克|阿拉木图|kazakhstan|almaty/i, 'KZ'],
  [/乌兹别克|塔什干|uzbekistan|tashkent/i, 'UZ'],
  [/巴西|圣保罗|里约|brazil|sao\s*paulo/i, 'BR'],
  [/阿根廷|布宜诺斯艾利斯|argentina|buenos\s*aires/i, 'AR'],
  [/智利|圣地亚哥|\bchile\b|santiago/i, 'CL'],
  [/哥伦比亚|波哥大|colombia|bogota/i, 'CO'],
  [/秘鲁|利马|\bperu\b|\blima\b/i, 'PE'],
  [/墨西哥|墨西哥城|\bmexico\b/i, 'MX'],
  [/巴拿马|panama/i, 'PA'],
  [/哥斯达黎加|costa\s*rica/i, 'CR'],
  [/乌拉圭|uruguay/i, 'UY'],
  [/厄瓜多尔|ecuador/i, 'EC'],
  [/委内瑞拉|venezuela/i, 'VE'],
  [/南非|约翰内斯堡|开普敦|south\s*africa|johannesburg|cape\s*town/i, 'ZA'],
  [/尼日利亚|拉各斯|nigeria|lagos/i, 'NG'],
  [/肯尼亚|内罗毕|kenya|nairobi/i, 'KE'],
  [/埃及|开罗|egypt|cairo/i, 'EG'],
  [/摩洛哥|卡萨布兰卡|morocco|casablanca/i, 'MA'],
  [/阿尔及利亚|algeria/i, 'DZ'],
  [/突尼斯|tunisia/i, 'TN'],
  [/加纳|ghana/i, 'GH'],
  [/阿联酋|迪拜|阿布扎比|\buae\b|\bdubai\b|abu\s*dhabi/i, 'AE'],
  [/沙特|利雅得|吉达|saudi|riyadh/i, 'SA'],
  [/卡塔尔|多哈|qatar|doha/i, 'QA'],
  [/科威特|kuwait/i, 'KW'],
  [/巴林|bahrain/i, 'BH'],
  [/阿曼|马斯喀特|oman|muscat/i, 'OM'],
  [/约旦|安曼|jordan|amman/i, 'JO'],
  [/以色列|特拉维夫|耶路撒冷|israel|tel\s*aviv/i, 'IL'],
  [/格鲁吉亚|第比利斯|georgia|tbilisi/i, 'GE'],
  [/亚美尼亚|埃里温|armenia|yerevan/i, 'AM'],
  [/阿塞拜疆|巴库|azerbaijan|baku/i, 'AZ'],
  [/罗马尼亚|布加勒斯特|romania|bucharest/i, 'RO'],
  [/保加利亚|索非亚|索菲亚|bulgaria|sofia/i, 'BG'],
  [/塞尔维亚|贝尔格莱德|serbia|belgrade/i, 'RS'],
  [/克罗地亚|萨格勒布|croatia|zagreb/i, 'HR'],
  [/斯洛文尼亚|slovenia/i, 'SI'],
  [/斯洛伐克|布拉迪斯拉发|slovakia|bratislava/i, 'SK'],
  [/爱沙尼亚|塔林|estonia|tallinn/i, 'EE'],
  [/拉脱维亚|里加|latvia|riga/i, 'LV'],
  [/立陶宛|维尔纽斯|lithuania|vilnius/i, 'LT'],
  [/摩尔多瓦|moldova/i, 'MD'],
  [/阿尔巴尼亚|albania/i, 'AL'],
  [/北马其顿|macedonia/i, 'MK'],
  [/波黑|bosnia/i, 'BA'],
  [/黑山|montenegro/i, 'ME'],
  [/塞浦路斯|cyprus/i, 'CY'],
  [/马耳他|malta/i, 'MT'],
  [/意大利|米兰|罗马|\bitaly\b|\bmilan\b|\brome\b/i, 'IT'],
  [/西班牙|马德里|巴塞罗那|\bspain\b|\bmadrid\b|barcelona/i, 'ES'],
  [/葡萄牙|里斯本|波尔图|portugal|lisbon/i, 'PT'],
  [/瑞士|苏黎世|日内瓦|switzerland|zurich|geneva/i, 'CH'],
  [/瑞典|斯德哥尔摩|sweden|stockholm/i, 'SE'],
  [/挪威|奥斯陆|norway|\boslo\b/i, 'NO'],
  [/芬兰|赫尔辛基|finland|helsinki/i, 'FI'],
  [/丹麦|哥本哈根|denmark|copenhagen/i, 'DK'],
  [/波兰|华沙|克拉科夫|poland|warsaw/i, 'PL'],
  [/乌克兰|基辅|ukraine|kyiv|kiev/i, 'UA'],
  [/爱尔兰|都柏林|ireland|dublin/i, 'IE'],
  [/奥地利|维也纳|austria|vienna/i, 'AT'],
  [/比利时|布鲁塞尔|belgium|brussels/i, 'BE'],
  [/卢森堡|luxembourg/i, 'LU'],
  [/冰岛|雷克雅未克|iceland|reykjavik/i, 'IS'],
  [/匈牙利|布达佩斯|hungary|budapest/i, 'HU'],
  [/捷克|布拉格|\bczech\b|prague/i, 'CZ'],
  [/希腊|雅典|\bgreece\b|athens/i, 'GR'],
  [/欧盟|european\s*union/i, 'EU'],
  [/中国|大陆|大陸|北京|上海|广州|深圳|杭州|成都|南京|武汉|重庆|西安|天津|苏州|\bchina\b/i, 'CN']
]

export function normalizeIsoCountryCode(code?: string | null): string | null {
  if (!code) return null
  const upper = code.trim().toUpperCase()
  if (upper === 'UK') return 'GB'
  if (/^[A-Z]{2}$/.test(upper)) return upper
  return null
}

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff
}

export type FlagToken =
  | { type: 'text'; value: string }
  | { type: 'flag'; code: string }

/**
 * Splits a string into plain text runs and ISO-3166 flag tokens for all Unicode
 * Regional Indicator pairs (including consecutive multi-flag strings like HK+SG+JP+US).
 */
export function tokenizeFlagRuns(text: string): FlagToken[] {
  if (!text) return []
  const cps = Array.from(text)
  const tokens: FlagToken[] = []
  let buf = ''
  const flush = () => {
    if (buf) {
      tokens.push({ type: 'text', value: buf })
      buf = ''
    }
  }

  for (let i = 0; i < cps.length; i += 1) {
    const ch = cps[i]
    const cp = ch.codePointAt(0) ?? 0
    if (i + 1 < cps.length) {
      const nextCp = cps[i + 1].codePointAt(0) ?? 0
      if (isRegionalIndicator(cp) && isRegionalIndicator(nextCp)) {
        flush()
        const iso = String.fromCharCode(65 + (cp - 0x1f1e6), 65 + (nextCp - 0x1f1e6))
        tokens.push({ type: 'flag', code: iso })
        i += 1
        if (i + 1 < cps.length && cps[i + 1].codePointAt(0) === 0xfe0f) {
          i += 1
        }
        continue
      }
    }
    buf += ch
  }
  flush()
  return tokens
}

export function inferCountryCodeFromText(text?: string | null): string | null {
  if (!text) return null
  const trimmed = text.trim()
  if (!trimmed) return null
  if (SKIP_EXACT.has(trimmed.toUpperCase())) return null

  const riFlags = tokenizeFlagRuns(trimmed).filter(
    (t): t is { type: 'flag'; code: string } => t.type === 'flag'
  )
  if (riFlags.length === 1) {
    return normalizeIsoCountryCode(riFlags[0].code)
  }

  const leading = trimmed.match(LEADING_CODE_RE)
  if (leading) {
    const raw = leading[1].toUpperCase()
    const normalized = raw === 'UK' ? 'GB' : raw
    const isBracketed = /^[\s]*[\[(（]/.test(trimmed)
    const isPipePrefixed = /^[\s]*[A-Z]{2}\s*\|/.test(trimmed)
    if (
      KNOWN_FLAG_ISO_CODES.has(normalized) &&
      (isBracketed || isPipePrefixed || !AMBIGUOUS_EN_PREFIX.has(raw))
    ) {
      return normalized
    }
  }

  for (const [re, iso] of KEYWORD_COUNTRY_RULES) {
    if (re.test(trimmed)) return iso
  }

  UPPERCASE_ISO_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = UPPERCASE_ISO_TOKEN_RE.exec(trimmed)) !== null) {
    const raw = match[1]
    const sliceFromToken = trimmed.slice(match.index).replace(/^[\s|_\-·•:：/\[(（]+/, '')
    if (/^CN2/i.test(sliceFromToken)) continue
    const normalized = raw === 'UK' ? 'GB' : raw
    if (KNOWN_FLAG_ISO_CODES.has(normalized) && !AMBIGUOUS_EN_PREFIX.has(raw)) {
      return normalized
    }
  }
  return null
}

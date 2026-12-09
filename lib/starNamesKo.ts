/**
 * 별 고유명의 한글 표기.
 *
 * 카탈로그(d3-celestial)는 고유명을 로마자로만 준다. 한국어 화면에서 설명은
 * "레굴루스"라고 쓰는데 목록과 제목은 "Regulus"로 나오면, 같은 별인지부터
 * 헷갈린다. 유래 문구(starLore.ts)가 이미 쓰는 표기와 반드시 같아야 한다.
 *
 * 밝은 별 위주다 — 항해력 57성 + 북극성, 유래가 있는 별, 별자리에서 가장 밝은
 * 별 일부. 여기 없는 이름은 로마자 그대로 둔다(틀린 표기보다 낫다).
 *
 * 표기는 발음을 옮긴 것이라 이름이 같으면 별자리가 달라도 같다 — Alnair가
 * 두 별에 붙어 있어도 둘 다 '알나이르'다. 그래서 별자리 없이 이름만으로 찾는다.
 */
const KO: Record<string, string> = {
  Acamar: "아카마르",
  Achernar: "아케르나르",
  Acrux: "아크룩스",
  Adhafera: "아다페라",
  Adhara: "아다라",
  Albireo: "알비레오",
  Alcor: "알코르",
  Aldebaran: "알데바란",
  Algenubi: "알게누비",
  Algieba: "알기에바",
  Algol: "알골",
  Alhena: "알헤나",
  Alioth: "알리오트",
  Alkaid: "알카이드",
  Almach: "알마크",
  Alnair: "알나이르",
  Alnilam: "알닐람",
  Alnitak: "알니타크",
  Alphard: "알파르드",
  Alphecca: "알페카",
  Alpheratz: "알페라츠",
  Alsephina: "알세피나",
  Altair: "알타이르",
  Ankaa: "안카",
  Antares: "안타레스",
  Arcturus: "아크투루스",
  Aspidiske: "아스피디스케",
  Atria: "아트리아",
  Avior: "아비오르",
  Bellatrix: "벨라트릭스",
  Betelgeuse: "베텔게우스",
  Canopus: "카노푸스",
  Capella: "카펠라",
  Castor: "카스토르",
  Chertan: "케르탄",
  Deneb: "데네브",
  Denebola: "데네볼라",
  Diphda: "디프다",
  Dubhe: "두베",
  Elnath: "엘나트",
  Eltanin: "엘타닌",
  Enif: "에니프",
  Fomalhaut: "포말하우트",
  Gacrux: "가크룩스",
  Gienah: "기에나",
  Hadar: "하다르",
  Hamal: "하말",
  "Kaus Australis": "카우스 아우스트랄리스",
  Kochab: "코카브",
  Markab: "마르카브",
  Megrez: "메그레즈",
  Menkalinan: "멘칼리난",
  Menkar: "멘카르",
  Menkent: "멘켄트",
  Merak: "메라크",
  Miaplacidus: "미아플라키두스",
  Mimosa: "미모사",
  Mira: "미라",
  Mirach: "미라크",
  Mirfak: "미르파크",
  Mirzam: "미르잠",
  Mizar: "미자르",
  Muhlifain: "무흘리파인",
  Naos: "나오스",
  Navi: "나비",
  Nunki: "눙키",
  Peacock: "피콕",
  Phecda: "페크다",
  // 한국어로는 고유명보다 '북극성'으로 통한다
  Polaris: "북극성",
  Pollux: "폴룩스",
  Procyon: "프로키온",
  Rasalas: "라살라스",
  Rasalhague: "라스알하그",
  Regor: "레고르",
  Regulus: "레굴루스",
  Rigel: "리겔",
  "Rigil Kentaurus": "리길 켄타우루스",
  Sabik: "사비크",
  Sadr: "사드르",
  Saiph: "사이프",
  Sargas: "사르가스",
  Shaula: "샤울라",
  Shedar: "셰다르",
  Sirius: "시리우스",
  Spica: "스피카",
  Suhail: "수하일",
  Thuban: "투반",
  Tiaki: "티아키",
  Vega: "베가",
  Wezen: "웨젠",
  Zosma: "조스마",
  Zubenelgenubi: "주벤엘게누비",
};

/** 한글 표기. 없으면 null — 부르는 쪽이 로마자를 그대로 쓴다. */
export function starNameKo(name: string | null | undefined): string | null {
  return name ? (KO[name] ?? null) : null;
}

/** 지금 언어로 보여 줄 이름. 한국어인데 표기가 없으면 원래 이름. */
export function localStarName(name: string, lang: "ko" | "en"): string {
  return lang === "ko" ? (KO[name] ?? name) : name;
}

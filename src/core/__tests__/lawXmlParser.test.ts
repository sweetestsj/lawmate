import { describe, expect, it } from 'vitest';
import {
  cleanXmlText,
  mergeAndSortPrecedents,
  parseDetcDetailXml,
  parseDetcListXml,
  parseLawRevisionListXml,
  parsePrecDetailXml,
  parsePrecListXml,
  splitXmlReferences,
} from '../lawXmlParser.ts';
import { SEED_PRECEDENTS } from '../seed.ts';

const PREC_LIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PrecSearch>
  <totalCnt>4</totalCnt>
  <prec>
    <판례일련번호>245678</판례일련번호>
    <사건명>임대차보증금반환 등</사건명>
    <사건번호>2023다245678</사건번호>
    <선고일자>2025.12.18</선고일자>
    <법원명>대법원</법원명>
    <사건종류명>민사</사건종류명>
    <판결유형>전원합의체 판결</판결유형>
    <판례상세링크>/DRF/lawService.do?OC=secret_api_key_do_not_leak&amp;target=prec&amp;ID=245678&amp;type=HTML</판례상세링크>
  </prec>
  <prec>
    <판례일련번호>249901</판례일련번호>
    <사건명>법인세부과처분취소</사건명>
    <사건번호>2024두39720</사건번호>
    <선고일자>20251205</선고일자>
    <법원명>대법원</법원명>
    <사건종류명>세무</사건종류명>
    <판결유형>판결</판결유형>
    <판례상세링크>http://www.law.go.kr/LSW/precInfoP.do?mode=0&amp;precSeq=249901&amp;OC=secret_api_key</판례상세링크>
  </prec>
  <prec>
    <판례일련번호>250011</판례일련번호>
    <사건명>특허등록무효</사건명>
    <사건번호>2024후10123</사건번호>
    <선고일자>2025-12-01</선고일자>
    <법원명>대법원</법원명>
    <사건종류명>특허</사건종류명>
    <판결유형>판결</판결유형>
  </prec>
  <prec>
    <판례일련번호>999999</판례일련번호>
    <사건명>날짜 누락 무효 레코드</사건명>
    <사건번호>2025다00001</사건번호>
    <선고일자>2025-02-30</선고일자>
  </prec>
</PrecSearch>`;

const PREC_DETAIL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PrecService>
  <판례정보일련번호>245678</판례정보일련번호>
  <사건명>담보신탁 임대차 보증금 반환책임</사건명>
  <사건번호>2023다245678</사건번호>
  <선고일자>2025.12.18</선고일자>
  <법원명>대법원</법원명>
  <사건종류명>민사</사건종류명>
  <판결유형>전원합의체 판결</판결유형>
  <판시사항><![CDATA[[1] 주택임대차보호법상 대항력 요건 &amp; &lt;갑 제1호증&gt;<br/>[2] 신탁원부 기재의 효력]]></판시사항>
  <판결요지>[1] 대항력을 갖춘 임차인에 대하여 양수인은 임대인 지위를 승계한다.&lt;br/&gt;[2] 신탁특약만으로 면책을 주장할 수 없다.</판결요지>
  <참조조문>[1] 주택임대차보호법 제3조 제1항, 제4항 / [2] 신탁법 제4조 제1항</참조조문>
  <참조판례>[1] 대법원 2019. 11. 14. 선고 2018다241458 판결(공2020상, 35), 대법원 2021. 4. 15. 선고 2019다297238 판결</참조판례>
  <판례내용><![CDATA[<p>1. 사건의 개요</p><p>원고는 임차인이다.</p><script>alert(1)</script><br/><p>[다수의견] 원심을 파기한다.</p>]]></판례내용>
  <판례상세링크>/DRF/lawService.do?OC=secret_token&amp;target=prec&amp;ID=245678&amp;type=HTML</판례상세링크>
</PrecService>`;

const DETC_LIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<DetcSearch>
  <Detc>
    <헌재결정례일련번호>77001</헌재결정례일련번호>
    <사건명>디지털 유산 열람 제한 위헌소원</사건명>
    <사건번호>2022헌바318</사건번호>
    <종국일자>20251120</종국일자>
    <재판부구분>전원재판부</재판부구분>
    <헌재결정례상세링크>/DRF/lawService.do?OC=secret_token&amp;target=detc&amp;ID=77001&amp;type=HTML</헌재결정례상세링크>
  </Detc>
  <Detc>
    <헌재결정례일련번호>77002</헌재결정례일련번호>
    <사건명>지정재판부 각하 결정</사건명>
    <사건번호>2025헌마11</사건번호>
    <종국일자>2025-11-10</종국일자>
    <재판부구분>지정재판부</재판부구분>
  </Detc>
</DetcSearch>`;

const DETC_DETAIL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<DetcService>
  <헌재결정례일련번호>77001</헌재결정례일련번호>
  <사건명>디지털 유산 열람 제한 위헌소원</사건명>
  <사건번호>2022헌바318</사건번호>
  <종국일자>2025.11.20</종국일자>
  <재판부구분>전원재판부</재판부구분>
  <판시사항><![CDATA[망인의 비공개 정보 열람 제한이 과잉금지원칙에 위배되는지 여부]]></판시사항>
  <결정요지><![CDATA[일률적 열람 차단은 재산권 및 알 권리를 과도하게 제한한다.<br/>다만 타인의 통신비밀 보호 기준이 필요하다.]]></결정요지>
  <참조조문>헌법 제17조 / 헌법 제23조</참조조문>
  <참조판례>헌재 2018. 8. 30. 2016헌마263</참조판례>
  <전문><![CDATA[1. 심판대상조항<br/>2. 전원재판부의 판단]]></전문>
</DetcService>`;

const LAW_LIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<LawSearch>
  <law>
    <법령일련번호>261234</법령일련번호>
    <법령명한글>주택임대차보호법</법령명한글>
    <공포일자>20251201</공포일자>
    <시행일자>20260301</시행일자>
    <제개정구분명>일부개정</제개정구분명>
    <소관부처명>법무부</소관부처명>
    <법령상세링크>/DRF/lawService.do?OC=secret_key&amp;target=law&amp;ID=261234&amp;type=HTML</법령상세링크>
  </law>
</LawSearch>`;

describe('lawXmlParser: Supreme Court (prec) & Constitutional Court (detc)', () => {
  it('parses PrecSearch list XML, maps categories, preserves string ids/dates, and strips OC keys from links', () => {
    const items = parsePrecListXml(PREC_LIST_XML);
    expect(items).toHaveLength(3);

    expect(items[0]).toMatchObject({
      seq: '245678',
      id: 'prec-245678',
      caseNumber: '2023다245678',
      court: '대법원',
      decisionDate: '2025-12-18',
      isEnBanc: true,
      category: '민사',
      sourceUrl: 'https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=245678',
    });
    expect(items[0]?.sourceUrl).not.toContain('secret_api_key');

    // 세무 -> 상사, http -> https, OC stripped
    expect(items[1]?.category).toBe('상사');
    expect(items[1]?.decisionDate).toBe('2025-12-05');
    expect(items[1]?.sourceUrl).toBe('https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=249901');

    // 특허 -> 행정, missing link built from seq
    expect(items[2]?.category).toBe('행정');
    expect(items[2]?.sourceUrl).toBe('https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=250011');
  });

  it('parses PrecService detail XML cleanly including CDATA, <br/> tags, parenthesized citations, and Korean angle brackets', () => {
    const parsed = parsePrecDetailXml(PREC_DETAIL_XML);
    expect(parsed).not.toBeNull();
    expect(parsed?.id).toBe('prec-245678');
    expect(parsed?.isEnBanc).toBe(true);
    expect(parsed?.issues).toContain('<갑 제1호증>');
    expect(parsed?.issues).toContain('&');
    expect(parsed?.issues).toContain('\n[2]');
    expect(parsed?.summary).toBe(
      '[1] 대항력을 갖춘 임차인에 대하여 양수인은 임대인 지위를 승계한다.\n[2] 신탁특약만으로 면책을 주장할 수 없다.',
    );
    expect(parsed?.referencedStatutes).toEqual([
      '주택임대차보호법 제3조 제1항',
      '제4항',
      '신탁법 제4조 제1항',
    ]);
    // Parenthesized comma "(공2020상, 35)" must NOT be split!
    expect(parsed?.referencedCases).toEqual([
      '대법원 2019. 11. 14. 선고 2018다241458 판결(공2020상, 35)',
      '대법원 2021. 4. 15. 선고 2019다297238 판결',
    ]);
    expect(parsed?.fullText).not.toContain('<script>');
    expect(parsed?.fullText).not.toContain('<p>');
    expect(parsed?.sourceUrl).toBe('https://www.law.go.kr/LSW/precInfoP.do?mode=0&precSeq=245678');
    expect(parsed?.sourceUrl).not.toContain('secret_token');
  });

  it('parses DetcSearch list XML & DetcService detail XML for Constitutional Court rulings', () => {
    const list = parseDetcListXml(DETC_LIST_XML);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      seq: '77001',
      id: 'detc-77001',
      court: '헌법재판소',
      category: '헌재',
      isEnBanc: true,
      decisionDate: '2025-11-20',
      sourceUrl: 'https://www.law.go.kr/LSW/detcInfoP.do?mode=0&detcSeq=77001',
    });
    expect(list[1]?.isEnBanc).toBe(false);

    const detail = parseDetcDetailXml(DETC_DETAIL_XML, list[0]);
    expect(detail).not.toBeNull();
    expect(detail?.court).toBe('헌법재판소');
    expect(detail?.category).toBe('헌재');
    expect(detail?.isEnBanc).toBe(true);
    expect(detail?.summary).toContain('일률적 열람 차단은');
    expect(detail?.referencedStatutes).toEqual(['헌법 제17조', '헌법 제23조']);
  });

  it('parses LawSearch statute revision notices and merges/sorts precedent lists cleanly', () => {
    const laws = parseLawRevisionListXml(LAW_LIST_XML);
    expect(laws).toEqual([
      {
        id: 'law-261234',
        lawId: '261234',
        name: '주택임대차보호법',
        promulgationDate: '2025-12-01',
        enforcementDate: '2026-03-01',
        revisionType: '일부개정',
        ministry: '법무부',
        sourceUrl: 'https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=261234',
      },
    ]);

    const prec = parsePrecDetailXml(PREC_DETAIL_XML)!;
    const detc = parseDetcDetailXml(DETC_DETAIL_XML)!;
    const duplicateRicher = { ...prec, fullText: `${prec.fullText}\n추가 본문` };

    const merged = mergeAndSortPrecedents([[prec, SEED_PRECEDENTS[5]!], [detc, duplicateRicher]]);
    expect(merged.map((p) => p.id)).toEqual(['prec-245678', 'detc-77001', SEED_PRECEDENTS[5]!.id]);
    expect(merged[0]?.fullText).toContain('추가 본문');
  });
});

describe('lawXmlParser: fail-closed & adversarial XML safety', () => {
  it('fails closed without throwing on malformed, truncated, or non-string XML inputs', () => {
    for (const bad of [null, undefined, 123, '', 'not xml', '<PrecSearch><prec><사건명>abc']) {
      expect(parsePrecListXml(bad)).toEqual([]);
      expect(parseDetcListXml(bad)).toEqual([]);
      expect(parseLawRevisionListXml(bad)).toEqual([]);
      expect(parsePrecDetailXml(bad)).toBeNull();
      expect(parseDetcDetailXml(bad)).toBeNull();
    }
    expect(mergeAndSortPrecedents(null as unknown as [])).toEqual([]);
  });

  it('rejects unsafe/external source links and XML entity expansion bombs', () => {
    const xssXml = `<PrecService>
      <판례정보일련번호>111</판례정보일련번호>
      <사건명>XSS 링크 테스트</사건명>
      <사건번호>2025다111</사건번호>
      <선고일자>2025-12-10</선고일자>
      <판결요지>요지 본문</판결요지>
      <판례상세링크>javascript:alert(1)</판례상세링크>
    </PrecService>`;
    expect(parsePrecDetailXml(xssXml)?.sourceUrl).toBe('');

    const externalXml = xssXml.replace('javascript:alert(1)', 'https://evil.example.com/phish');
    expect(parsePrecDetailXml(externalXml)?.sourceUrl).toBe('');

    const entityBomb = `<!DOCTYPE lolz [
      <!ENTITY a "lol">
      <!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">
    ]><PrecService><사건명>&b;</사건명></PrecService>`;
    expect(parsePrecDetailXml(entityBomb)).toBeNull();
  });

  it('handles repeated unclosed angle brackets in linear time without ReDoS', () => {
    const manyBrackets = '<br'.repeat(25_000);
    expect(cleanXmlText(manyBrackets)).toBe(manyBrackets);
    expect(splitXmlReferences(`민법 제1조, ${'<'.repeat(25_000)}`)).toHaveLength(2);
  });
});

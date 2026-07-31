/**
 * dowsing が出す成果物に載せる URL。
 *
 * PR コメント・HTML レポート・SARIF は、**dowsing を知らない相手が読む場所**に届く。
 * そこに相対パス（`docs/04-metrics.md`）を書くと、リポジトリの外からは辿れない。
 * 絶対 URL にしておけば、その出力を読んだ人やエージェントがそのまま入口に来られる。
 * 出力そのものを流入経路として扱う、ということ。
 */
export const DOCS_URL = "https://dowsing.yhay81.com";

/** 式・閾値の一覧（数値の出典） */
export const METRICS_URL = `${DOCS_URL}/metrics/`;

/** 結果の読み方（何を言ってよくて、何を言ってはいけないか） */
export const READING_URL = `${DOCS_URL}/guide/reading-results`;

/** データ品質（何を除外しているか・shallow clone の影響） */
export const DATA_QUALITY_URL = `${DOCS_URL}/metrics/data-quality`;

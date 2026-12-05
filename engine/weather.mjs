// 天候と日没でダイヤを動かす（gakuさん）。空路は変えない。変えるのは速度・運休・最終便だけ。
// SPEC に次の行があれば働く（どちらも無くてよい。無ければ今までどおり）:
//   chaos.wind_mps     … 風速（m/s）
//   service.sunset_s   … 日没の時刻（ダイヤの 0 秒からの秒数）
//
// 風（てったさんの調査より: 落下範囲は「速度 + 風速」に比例して広がる。固定空路は設計上の最大風速で一度だけ決め、
//     それを超えたら空路を動かさず運休する）:
//   WIND_FREE_MPS 以下     … 平常どおり
//   そこから WIND_LIMIT_MPS まで … 減速して「巡航速度 + 風速」を一定に保つ（落下範囲を広げない）。所要時間が延びる
//   WIND_LIMIT_MPS を超える … 全便運休
// 日没（夜間飛行は別の承認が要るので、許可に含めない前提）:
//   終点への到着が sunset_s を過ぎる便は運休。直通で機体を受け取る便は、渡す便が運休なら一緒に運休する。
// しきい値の 5 m/s は「催し場所の上空は風速 5 m/s 以上で飛行しない」の基準、10 m/s はこの設計で仮に置いた最大風速。
export const WIND_FREE_MPS = 5;
export const WIND_LIMIT_MPS = 10;

// 戻り値: { spec: 計画に使う SPEC（巡航速度だけ差し替え）, weather: { wind_mps, cruise_mps, slowed, suspended, sunset_s } }
export function applyWeather(spec) {
  const base = spec.safety.cruise_speed_mps;
  const wind = Number.isFinite(spec.chaos?.wind_mps) ? Math.max(0, spec.chaos.wind_mps) : null;
  const sunset = Number.isFinite(spec.service?.sunset_s) ? spec.service.sunset_s : null;
  const suspended = wind != null && wind > WIND_LIMIT_MPS;
  const cruise = wind == null || suspended ? base : Math.min(base, base + WIND_FREE_MPS - wind);
  const weather = { wind_mps: wind, cruise_mps: cruise, slowed: cruise < base, suspended, sunset_s: sunset };
  if (!weather.slowed) return { spec, weather };
  return { spec: { ...spec, safety: { ...spec.safety, cruise_speed_mps: cruise } }, weather };
}

// 日没までに終点へ着けない便を外す。戻り値: { trips, cancelled: 外した便の数 }
export function applySunset(trips, sunset) {
  if (sunset == null) return { trips, cancelled: 0 };
  const gone = new Set();
  for (const t of trips) if (t.stops.at(-1).arr > sunset) gone.add(t.id);
  // 直通: 渡す便が無くなれば、受ける便も飛べない（便の並びによらないよう、増えなくなるまで回す）
  for (let grew = true; grew;) {
    grew = false;
    for (const t of trips) {
      if (t.through_from && gone.has(t.through_from) && !gone.has(t.id)) { gone.add(t.id); grew = true; }
    }
  }
  return { trips: trips.filter((t) => !gone.has(t.id)), cancelled: gone.size };
}

// 出荷ログに足す一言（何も起きていなければ空文字）
export function weatherNote(weather, cancelled) {
  const out = [];
  if (weather.suspended) out.push(`風 ${weather.wind_mps}m/s（上限 ${WIND_LIMIT_MPS}m/s 超）で全便運休`);
  else if (weather.slowed) out.push(`風 ${weather.wind_mps}m/s で巡航 ${weather.cruise_mps}m/s に減速`);
  if (weather.sunset_s != null && !weather.suspended) out.push(`日没 ${weather.sunset_s}s で ${cancelled} 便運休`);
  return out.length ? `・${out.join('・')}` : '';
}

// ZCMU 云课堂点播接口（只读 + 视频地址）。鉴权头是 Jwt-Token。
const BASE = 'https://live.zcmu.edu.cn/jy-application-resourcemanage'

export function cnTime(ms) {
  if (!ms) return ''
  const d = new Date(Number(ms) + 8 * 3600 * 1000)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 16).replace('T', ' ')
}

export function cnDate(ms) {
  return cnTime(ms).slice(0, 10)
}

async function apiGet(path, token, { signal } = {}) {
  if (!token) throw new Error('尚未配置 ZCMU 登录 token：请在「课堂总结」面板粘贴 token，或设置环境变量 ZCMU_JWT_TOKEN。')
  let res
  try {
    res = await fetch(BASE + path, {
      headers: { 'Jwt-Token': token, Accept: 'application/json, text/plain, */*' },
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new Error(`无法连接云课堂接口：${error?.message ?? error}`)
  }
  const text = await res.text()
  if (!res.ok) throw new Error(`云课堂接口 HTTP ${res.status}：${text.slice(0, 200)}`)
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error('云课堂接口返回的不是 JSON')
  }
  if (json?.ok === false || (json?.status != null && Number(json.status) !== 200)) {
    throw new Error(String(json?.message || `云课堂接口错误（status ${json?.status ?? '未知'}）`))
  }
  return json
}

export async function listCourses(token, opts = {}) {
  const path =
    '/mobile/union/vod_live_new?orgaIds=&courTransferFlag=&labeIds=' +
    '&page.pageIndex=1&page.pageSize=100&page.orders[0].asc=false' +
    '&page.orders[0].field=courBeginTime&courStatus=1'
  const data = await apiGet(path, token, opts)
  const records = data?.data?.records ?? []
  return records.map((r) => ({
    teclId: r.teclId,
    name: String(r.subjName ?? ''),
    teachers: Array.isArray(r.teacNames) ? r.teacNames.join('、') : String(r.teacNames ?? ''),
    subjCode: String(r.subjCode ?? ''),
    org: Array.isArray(r.orgaNames) ? r.orgaNames.join(' / ') : String(r.orgaNames ?? ''),
    sessionCount: Number(r.vodCourseNum) || 0,
    yearTerm: `${r.acyeBeginYear ?? ''}-${r.acyeEndYear ?? ''}学年第${r.acteName ?? ''}学期`,
  }))
}

export async function listLessons(teclId, token, opts = {}) {
  const id = String(teclId ?? '').trim()
  if (!id) throw new Error('teclId 不能为空')
  const path =
    '/v1/subject_vod_list_new?page.pageIndex=1&page.pageSize=1000' +
    `&teclIds=${encodeURIComponent(id)}` +
    '&page.orders%5B0%5D.asc=true&page.orders%5B0%5D.field=courBeginTime'
  const data = await apiGet(path, token, opts)
  const records = data?.data?.records ?? []
  return records.map((r, index) => ({
    index,
    courseId: String(r.id),
    courseName: String(r.subjName ?? ''),
    teachers: Array.isArray(r.teacNames) ? r.teacNames.join('、') : String(r.teacNames ?? ''),
    begin: String(r.courBeginTime ?? ''),
    end: String(r.courEndTime ?? ''),
    week: r.weekNo ?? null,
    leti: r.letiNumber ?? null,
    room: String(r.clroName ?? ''),
    hasPpt: r.coursePptSliceStatus === 5,
  }))
}

export async function fetchLessonRaw(courseId, token, opts = {}) {
  const id = String(courseId ?? '').trim()
  if (!id) throw new Error('courseId 不能为空')
  const [videoinfo, subtitles, ppt, urls] = await Promise.all([
    apiGet(`/v1/course_vod_videoinfos?courseId=${encodeURIComponent(id)}`, token, opts),
    apiGet(`/v1/course_vod_subtitle_with_keyword?courseId=${encodeURIComponent(id)}`, token, opts),
    apiGet(`/v1/course/ai/ppt?courseId=${encodeURIComponent(id)}`, token, opts),
    apiGet(`/v1/course_vod_urls_new?courseId=${encodeURIComponent(id)}`, token, opts),
  ])
  return { videoinfo, subtitles, ppt, urls }
}

export async function fetchCoursesRaw(token, opts = {}) {
  const path =
    '/mobile/union/vod_live_new?orgaIds=&courTransferFlag=&labeIds=' +
    '&page.pageIndex=1&page.pageSize=100&page.orders[0].asc=false' +
    '&page.orders[0].field=courBeginTime&courStatus=1'
  const data = await apiGet(path, token, opts)
  return data?.data?.records ?? []
}

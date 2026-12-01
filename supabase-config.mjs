// Claude 밖(GitHub Pages 등)에서 열었을 때 쓰는 기기 간 동기화 설정.
// publishable 키는 브라우저에 공개돼도 되는 키예요. 실제 보호는 study 테이블의 RLS가 맡아요.
// secret / service_role 키는 절대 여기에 넣지 마세요.
// 비워 두면(빈 문자열) 동기화 없이 이 기기 저장만 사용해요.
export const SUPABASE_URL = 'https://vfkalqunkkqyuutoklbh.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_JnK95io1Bd-4pccgkOKY1A_OzailggG';

// 기기 간 동기화가 되는 사이트 주소. Claude 게시 페이지에서 Claude 저장이 안 될 때 이 주소로 안내해요.
export const SYNC_SITE_URL = 'https://sanghalee.github.io/safety/';

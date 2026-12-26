사이트맵을 제출했는데도 Search Console에 페이지가 ‘크롤링됨 - 현재 색인이 생성되지 않음’ 또는 ‘발견됨 - 현재 색인이 생성되지 않음’으로 남아 있나요? Webmaster Tools가 다른 일을 하는 동안 해당 페이지의 색인 생성을 요청하고 수정 결과를 확인합니다. 사이트 일괄 추가 및 인증, 사이트맵 제출, 도메인의 Cloudflare 이전, Namecheap 네임서버 변경도 지원합니다.

웹마스터 콘솔에서 몇 시간씩 클릭해야 하는 일괄 작업을 사이드바 하나로 처리합니다. 현재 Google Search Console에서 작동하며, Bing Webmaster Tools와 Yandex.Webmaster는 지원 예정입니다.

**Google Search Console**

- Google이 건너뛴 페이지의 색인 생성 요청. ‘페이지 색인 생성’ 보고서에서 사유 페이지를 열고 ‘URLs from the reason page’를 누르세요. 확장 프로그램이 열려 있는 Search Console 탭에서 URL마다 ‘색인 생성 요청’을 클릭하고, 사람과 비슷한 속도를 유지하며, Google의 일일 할당량에 도달하면 일시 중지하고, 마지막에 ‘수정 결과 확인’을 누릅니다. 붙여 넣은 목록, 파일, 사이트맵, Search Console 내보내기 파일도 사용할 수 있습니다.
- 요청 전에 목록 확인. 사유 표에는 사이트가 지금 제공하는 것이 아니라 Google이 기억하는 것이 담겨 있습니다. 리디렉션, 404, noindex가 있거나 canonical이 다른 주소를 가리키는 페이지, DNS에서 더 이상 조회되지 않는 호스트가 흔히 섞여 있습니다. ‘Check URLs’는 브라우저에서 각 페이지를 확인하고 Google이 거부할 페이지를 표시합니다. ‘Remove from the list’로 이를 작업에서 빼면 일일 할당량을 색인을 생성할 수 있는 페이지에 쓸 수 있습니다.
- 사이트맵 일괄 제출. 하나의 주소 템플릿으로 모든 사이트에 사이트맵을 제출하고 Search Console의 응답을 보여 줍니다.
- 사이트 일괄 추가 및 인증. 도메인 목록을 붙여 넣으면 확장 프로그램이 Search Console 속성으로 추가하고 DNS TXT 레코드로 소유권을 인증합니다. Cloudflare에서는 레코드를 직접 만들고 Google이 확인할 때까지 기다리며, 다른 DNS 호스트에서는 수동으로 추가할 레코드를 보여 줍니다.

**Cloudflare 및 Namecheap**

- Cloudflare 영역과 레코드. 원하는 경우 사이트의 레코드와 함께 도메인을 Cloudflare에 추가합니다.
- Namecheap 네임서버. Namecheap API 키가 있으면 같은 작업에서 도메인의 네임서버를 Cloudflare로 변경합니다. 먼저 각 도메인의 DNS 레코드를 Namecheap에서 새 영역으로 복사하므로 사이트와 메일이 계속 작동합니다. 레코드를 모두 복사할 수 없는 도메인(URL 리디렉션, Namecheap 메일 전달)은 그대로 두고 작업 로그에 이유를 남깁니다.
- 찾기. Cloudflare와 Namecheap 연결에서 보이는 모든 도메인을 표 하나로 보여 줍니다. 도메인이 속한 계정, 상태, 네임서버를 확인할 수 있습니다. 입력해서 필터링하거나 도메인 목록을 붙여 넣고, 클릭 한 번으로 Cloudflare 대시보드에서 영역을 열고, CSV로 내보낼 수 있습니다.

**로그인 보관함**

- Google, Cloudflare, Namecheap 계정마다 로그인, 비밀번호, 2FA 비밀 키를 해당 연결 옆에 보관하고, 클릭 한 번으로 현재 2FA 코드를 받을 수 있습니다.
- 마스터 비밀번호로 브라우저 안에서 암호화됩니다(AES-256-GCM, 키는 Argon2id로 생성). 지정한 시간이 지나거나 브라우저를 다시 시작하면 자동으로 잠깁니다.

**작업**

- 작업은 백그라운드에서 실행되고, 브라우저를 다시 시작해도 유지되며, 일시 중지와 재개, CSV 내보내기가 가능합니다.
- 작업에 사용자의 확인이 필요하면 툴바 아이콘에 표시됩니다.
- 여러 Google 계정과 Cloudflare, Namecheap 연결을 함께 사용할 수 있으며, 각 작업은 어느 계정의 것인지 기억합니다.
- 암호화된 백업 파일로 Cloudflare와 Namecheap 연결, 설정, 보관함을 다른 브라우저로 옮길 수 있습니다.

확장 프로그램이 직접 색인을 생성하지는 않으며, Google이 페이지를 색인하도록 만들 수도 없습니다. 결정은 Google이 합니다. 반복적인 클릭 작업을 대신해 줄 뿐입니다.

**향후 계획**

일정은 미정이지만 Bing Webmaster Tools 및 IndexNow, Yandex.Webmaster, URL 일괄 삭제, 더 많은 등록 대행업체, Bunny DNS를 지원할 예정입니다. 로드맵과 아이디어 제안: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**인터페이스 언어**

영어와 러시아어. 다른 언어도 지원할 예정입니다.

**개인정보 보호**

분석 도구도 원격 분석도 없으며, 서버에 아무것도 저장하지 않습니다. 요청은 사용자의 브라우저에서 본인 계정으로 Google, Cloudflare, Namecheap에 전송됩니다. 기본 제공 Google 클라이언트로 로그인할 때만 로그인 서버 auth.webmaster.software를 거치며, 이 서버는 아무것도 저장하지 않습니다. 개인정보처리방침: [webmaster.software/privacy](https://webmaster.software/privacy/)

오픈 소스(MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

가이드: [webmaster.software/guides](https://webmaster.software/guides/)

# OMO 캐릭터 이식 파일

`orbit-scene.js` 하나에 코어 ORBIT, 오포·옵시오·오토, 브리핑, 스타일이 모두 들어 있습니다.
모델 파일(GLB)은 필요 없고, 앱이 이미 제공하는 `/vendor/three.module.js`를 씁니다.

## 이식

1. 앱의 `public/orbit-scene.js`를 다른 이름으로 백업합니다.
2. 이 폴더의 `orbit-scene.js`를 그 자리에 넣습니다.
3. 브라우저에서 새로고침합니다. 서버 재시작은 필요 없습니다. HTML은 아래 표의 구조를 갖춰야 합니다.

되돌리려면 백업한 파일을 다시 넣으면 됩니다.

## 앱에서 읽는 것

| 위치 | 쓰임 |
| --- | --- |
| `#orbit-visual` | 넷이 함께 움직이는 장면. 안에 `.orbit-path`(궤도 선), `.orbit-core`, `.orbit-route`가 있어야 함 |
| `.orbit-core` 안의 `#orbit-canvas` | ORBIT이 그려지는 자리 |
| `#intro[data-orbit]` (`idle`/`oppo`/`obsio`/`outo`) | 브리핑 문장, ORBIT 반응 |
| `#intro[data-view]` (`notices`/`studio`/`outo`) | 이 화면에서는 담당 위성(오포/옵시오/오토)만 크게 서 있음 |
| `#agent-live`, `#recommendation-count`, `#official-sources` | 브리핑 내용 |
| `.orbit-step.oppo/.obsio/.outo`의 `.orbit-face`, `is-active` | ORBIT 둘레를 도는 세 위성과 활성 표시 |
| `#chat-log` 안의 `.work-stage[data-worker]` | 있는 동안 해당 위성이 가운데로 들어오고 ORBIT은 그 궤도 자리로 비켜남. 없으면 `#intro[data-orbit]`을 따름 |

이 이름들을 바꾸면 해당 기능이 멈춥니다.

## 얼굴에 비치는 화면

브라우저는 웹페이지가 허락 없이 화면을 캡처하지 못하게 합니다. 그래서 지금 보고 있는 이 페이지의
상자·제목·글줄 위치를 읽어 작은 그림으로 다시 그린 뒤 좌우를 뒤집어 비춥니다.
스크롤하거나 내용이 바뀌면 따라 바뀝니다. 다른 탭이나 바탕화면은 비치지 않습니다.
입력칸의 값은 읽지 않으며, 그림은 저장하거나 전송하지 않습니다.

## 수정

원본은 `omo-web/src`에 있습니다. `npm run build:port`로 다시 만들고,
`npm run preview:port`로 8811 포트에서 실행 중인 앱에 입혀 봅니다(읽기 전용).

import { OrbitCore } from './orbit-core.js';

const LINES = [
  '오르빗이에요. 지금 궤도는 안정적이에요. 오늘은 어디부터 살펴볼까요? 🪐',
  '천천히 가도 괜찮아요. 전체 그림은 제가 보고 있을게요.',
  '지금까지 쌓아온 경험들, 하나의 궤도로 이어볼까요? ✨',
  '다음 한 바퀴도 함께할게요. 준비되면 말해주세요. 🪐',
];

const line = document.querySelector('#line');
let current = 0;
line.textContent = LINES[0];

function speak() {
  current = (current + 1) % LINES.length;
  line.textContent = LINES[current];
}

try {
  const orbit = new OrbitCore(document.querySelector('#stage'), { onTap: speak });
  line.addEventListener('click', () => { orbit.pulse(); speak(); });
  import.meta.hot?.dispose(() => orbit.dispose());
} catch (error) {
  console.error(error);
  line.disabled = true;
  line.textContent = '화면을 그리지 못했어요. 브라우저의 WebGL 설정을 확인해 주세요.';
}

// Everything the game says. English is what gets recorded; Russian is a quiet second line for the
// player in recording mode.
export const ROOM = {
  baseline: 'Thin Walls', stairs: 'The stairs', boiler: 'The boiler', kitchen: 'Kitchen, 4B',
  won: 'He moved over', lost: 'Out you go', dawn: 'The sun got here first', stopped: 'Shift cut short',
};
export const END = {
  won: ['There is room for two at that table. Lock up on your way out.', 'Он подвинулся. За столом хватит места двоим.'],
  lost: ['He heard someone in a hurry and put you out in the snow. It was only you.', 'Он услышал чужую спешку и выставил вас на снег.'],
  dawn: ['Nobody won. The boiler is warm and he went back to sleep.', 'Никто не выиграл. Котел теплый, он снова уснул.'],
  stopped: ['You went home before the round was done.', 'Раунд закончился раньше срока.'],
};
const L = {
  sit: ['Sit. Breathe the way you do when nobody asks.', 'Сидите и дышите как обычно.'],
  lodger: ['Six windows, one boiler, and one lodger who has never paid rent.', 'Сидите спокойно. Дом запоминает ваш пульс.'],
  who: ['He is a domovyk. He hears hearts, and he has opinions.', 'Это домовой, он слышит сердце. Дышите ровно.'],
  yours: ['He is learning yours. All night you only have to match yourself.', 'Он запоминает вас. Сравнивать будем только с вами.'],
  climb: ['Go up past him. Breathe like you did outside, or slower.', 'Поднимайтесь: дышите как в начале или медленнее.'],
  climbPulse: ['Go up past him. Keep your heart where it was outside.', 'Поднимайтесь: держите пульс как в начале.'],
  creak: ['Loose stair. Stop. Let the air out slowly.', 'Скрипнуло. Замрите, медленный выдох.'],
  settled: ['He rolls over. Keep going.', 'Он перевернулся. Дальше.'],
  hot: ['Too loud. His ear is up.', 'Громко. Медленнее, он прислушался.'],
  awake: ['He is up. Long breath out, now.', 'Он проснулся. Длинный выдох.'],
  bang: ['The boiler kicked and took the lights. Bring your needle back to green.', 'Котел бахнул. Успокойтесь: стрелка в зеленое.'],
  high: ['That needle is you. Wait for it to come down.', 'Стрелка это вы. Ждите, пока опустится.'],
  hold: ['Green. Keep it there and walk to the door.', 'Зеленое. Держите, идем к двери.'],
  knock: ['Again! Let it pass.', 'Еще раз! Пусть пройдет.'],
  table: ['He got here first. Sit down and breathe when he breathes.', 'Он уже тут. Дышите вместе с ним.'],
  tablePulse: ['He got here first. Sit with him and keep your heart quiet.', 'Он уже тут. Посидите спокойно.'],
  follow: ['Grey stitches are his. In as they climb, out as they drop.', 'Серые стежки его: вверх вдох, вниз выдох.'],
  together: ['That\'s it. Same breath.', 'Так. В одно дыхание.'],
  quiet: ['That\'s it. He likes a quiet heart.', 'Так. Спокойное сердце ему нравится.'],
  ear: ['One ear down. Stay with him.', 'Он опустил ухо. Не сбивайтесь.'],
  bread: ['He takes the bread.', 'Он взял хлеб.'],
  kettle: ['The kettle is singing at him. Longer out.', 'Чайник свистит. Выдыхайте дольше.'],
};
const ALONE = ['I can\'t see you breathe. In this room he goes by your heart alone.', 'Дыхания не видно. В этой комнате считаем только пульс.'];
const FIX = {
  finding: ['Finding your pulse. Face the light and hold still.', 'Ищу пульс. Лицо к свету, не двигайтесь.'],
  pulse: ['I lost your pulse. Face the light, head still.', 'Нет пульса. Лицо к свету, голову не двигайте.'],
  breath: ['I can\'t see you breathe. Lean back until your chest is in the picture.', 'Не видно дыхания. Отодвиньтесь, чтобы грудь была в кадре.'],
  validation: ['I can\'t read you. Face the camera, light in front.', 'Камера вас не видит. Лицо в кадр, свет спереди.'],
  back: ['Back on the line. Finding you again, hold still.', 'Связь есть. Ищу вас заново, не двигайтесь.'],
  offline: ['The line dropped. Calling back.', 'Связь пропала. Подключаюсь снова.'],
};
export const HELD_RU = ['Дом затаил дыхание.', 'Часы стоят, пока нет настоящих показаний.'];
export const HELD = ['The house is holding its breath', 'The clock is stopped until there is a real reading.'];

/** What to say about a missing signal. `hint` is the SDK's own advice and wins when there is one. */
export const fix = (g, hint, offline, back) => (offline ? FIX.offline : back && g.pause !== 'validation' ? FIX.back : g.pause === 'validation' || (g.pause && g.validation === 11 && hint) ? [plain(hint) || FIX.validation[0], plainRu(hint, FIX.validation[1])] : FIX[g.pause]);
export const finding = FIX.finding;
/** The SDK's advice on frame rate is written for developers. The player gets it in plain words. */
export const plain = (hint) => (/frames per second/i.test(hint) ? 'Too few pictures from the camera. More light, and close other apps.' : hint);
export const plainRu = (hint, ru) => (/frames per second/i.test(hint) ? 'Мало кадров с камеры. Добавьте света и закройте другие приложения.' : ru);

/** The line for this moment. `since(event)` gives seconds since a rules event. */
export function line(g, over, since) {
  if (g.stage === 'baseline') return g.progress < 0.24 ? L.sit : g.progress < 0.5 ? L.lodger : g.progress < 0.76 ? L.who : L.yours;
  if (since('alone') < 4) return ALONE;
  if (g.stage === 'stairs') {
    if (g.wake > 0.72) return L.awake;
    if (g.creak === 'on') return L.creak;
    if (g.calm === false) return L.hot;
    if (since('settled') < 4) return L.settled;
    return g.pulseOnly ? L.climbPulse : L.climb;
  }
  if (g.stage === 'boiler') {
    if (since('knock') < 2.5) return L.knock;
    if (since('boiler') < 4) return L.bang;
    return over > g.rules.pulseSlack ? L.high : L.hold;
  }
  if (g.stage === 'kitchen') {
    if (since('bread') < 4) return L.bread;
    if (since('ear') < 4) return L.ear;
    if (since('kitchen') < 4.5) return g.pulseOnly ? L.tablePulse : L.table;
    if (g.pulseOnly) return g.together ? L.quiet : L.tablePulse;
    if (g.kettle >= 1) return L.kettle;
    return g.together ? L.together : L.follow;
  }
  return END[g.stage] ?? ['', ''];
}

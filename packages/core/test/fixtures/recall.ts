/** Facts and questions that share few words with them, the way people really ask. */
export const FACTS: [string, string, string][] = [
  ['user', 'allergic to', 'peanuts'], ['user', 'works as', 'nurse on night shifts'], ['user', 'has sister', 'Meera'], ['Meera', 'birthday', '14 March'],
  ['user', 'is saving for', 'a trip to Japan'], ['user', 'dislikes', 'phone calls before noon'], ['user', 'drives', 'a Honda City'], ['user', 'has exam', 'organic chemistry on 20 January'],
  ['user', 'goes running', 'Tuesday and Thursday mornings'], ['user', 'landlord is', 'Mr Rao'], ['user', 'rent due', '5th of every month'], ['user', 'dog is called', 'Biscuit'],
  ['Biscuit', 'vet is', 'Dr Shah at PawCare'], ['user', 'laptop is', 'ThinkPad with 16 GB RAM'], ['user', 'favourite cuisine', 'Thai'], ['user', 'best friend', 'Arjun'],
  ['Arjun', 'moved to', 'Berlin'], ['user', 'is learning', 'the guitar'], ['user', 'takes', 'vitamin D after breakfast'], ['user', 'side project', 'a plant watering robot'],
  ['user', 'prefers', 'short answers'], ['user', 'bank', 'HDFC'], ['user', 'wants to', 'sleep before 11 pm'], ['user', 'gym', 'Cult Indiranagar']
];

export const QUESTIONS: [string, string][] = [
  ['Order me a snack for the evening', 'peanuts'], ['When am I free to sleep in?', 'night shifts'], ['What gift should I get my sibling?', 'Meera'], ['Can I book a call at 9 am?', 'before noon'],
  ['Is my car due for service?', 'Honda'], ['What should I study tonight?', 'chemistry'], ['Schedule something for Tuesday 7 am', 'running'], ['Do I owe any money this week?', '5th'],
  ['My puppy is sick, who do I contact?', 'PawCare'], ['Can my computer run this game?', 'ThinkPad'], ['Pick a restaurant for dinner', 'Thai'], ['Who do I know in Germany?', 'Berlin'],
  ['Any music practice today?', 'guitar'], ['Did I have my supplements?', 'vitamin'], ['What invention am I building?', 'robot'], ['Is it too late to start a movie?', '11 pm'],
  ['What is my dog called?', 'Biscuit'], ['Who is my landlord?', 'Rao'], ['What is my rent due date?', '5th'], ['Where does Arjun live?', 'Berlin']
];

const WHO = ['Kabir', 'Leela', 'Farhan', 'Tess', 'Ivan', 'Noor', 'Dev', 'Hana', 'Oscar', 'Pooja', 'Marcus', 'Yuki', 'Sana', 'Victor', 'Anita', 'Jonas', 'Rhea', 'Tariq', 'Clara', 'Nikhil'];
const WHAT: [string, string[]][] = [
  ['works at', ['a print shop', 'the city library', 'a shipping firm', 'an architecture studio', 'a flower market']],
  ['lives in', ['Lisbon', 'Nagpur', 'Toronto', 'Osaka', 'Leeds']],
  ['birthday', ['2 June', '19 August', '7 October', '30 April', '11 December']],
  ['plays', ['chess on Sundays', 'badminton', 'the violin', 'football', 'poker']],
  ['drives', ['a red scooter', 'an old Fiat', 'a delivery van', 'a Tata Nexon', 'a pickup truck']],
  ['cooks', ['biryani', 'ramen', 'lasagne', 'dosa', 'tacos']],
  ['has exam', ['statistics in May', 'driving theory', 'French B1', 'bar exam in July', 'pharmacology']],
  ['owns', ['a parrot', 'two cats', 'a telescope', 'a sewing machine', 'a kayak']],
  ['meets on', ['Monday evenings', 'the first Friday', 'Wednesday at noon', 'Saturday mornings', 'every second Sunday']],
  ['is reading', ['a book on bridges', 'a crime novel', 'poems', 'a history of tea', 'a travel diary']],
  ['wants to', ['open a bakery', 'learn to sail', 'move abroad', 'buy a flat', 'run a marathon']],
  ['favourite colour', ['teal', 'mustard', 'maroon', 'silver', 'lilac']],
  ['bank', ['Axis', 'Barclays', 'Monzo', 'SBI', 'Chase']],
  ['takes', ['the 8 am train', 'photos of birds', 'iron tablets', 'the ferry', 'sugar in coffee']],
  ['laptop is', ['a MacBook Air', 'a Dell XPS', 'a Surface', 'a Chromebook', 'an Asus Zenbook']],
  ['doctor is', ['Dr Klein', 'Dr Menon', 'Dr Alvarez', 'Dr Cho', 'Dr Weiss']],
  ['rents', ['a garage', 'a studio', 'an allotment', 'a locker', 'an office desk']],
  ['dislikes', ['crowds', 'coriander', 'early meetings', 'horror films', 'lifts']],
  ['is allergic to', ['pollen', 'shellfish', 'latex', 'cats', 'penicillin']],
  ['studied', ['law', 'geology', 'music', 'nursing', 'design']]
];

const MINE: [string, (i: number) => string][] = [
  ['bought', (i) => `${['a lamp', 'a kettle', 'running shoes', 'a desk', 'headphones', 'a jacket'][i % 6]} in ${2005 + (i % 21)}`],
  ['visited', (i) => `${['Goa', 'Prague', 'Hampi', 'Kyoto', 'Mysore', 'Rome', 'Dubai'][i % 7]} in ${2001 + (i % 25)}`],
  ['watched', (i) => `episode ${i} of a cooking show`],
  ['read', (i) => `chapter ${i} of a book on rivers`],
  ['met', (i) => `${WHO[i % WHO.length]} at event number ${i}`],
  ['likes', (i) => `the ${['blue', 'green', 'old', 'small', 'loud'][i % 5]} mug number ${i}`],
  ['worked on', (i) => `report number ${i} about ${['roads', 'parks', 'water', 'schools'][i % 4]}`],
  ['paid', (i) => `${100 + i} rupees for ${['tea', 'a taxi', 'printing', 'repairs'][i % 4]}`]
];

/** Small things about the user, the harder case: they compete for the page as equals. */
export function trivia(n: number): [string, string, string][] {
  return Array.from({ length: n }, (_, i) => ['user', MINE[i % MINE.length]![0], MINE[i % MINE.length]![1](i)]);
}

/** Facts about other people that look like the real ones, so finding the right one is not free. */
export function others(n: number): [string, string, string][] {
  const out: [string, string, string][] = [];
  for (let i = 0; i < n; i++) {
    const [p, os] = WHAT[i % WHAT.length]!;
    const who = WHO[Math.floor(i / WHAT.length) % WHO.length]!;
    out.push([who, p, os[(i * 7 + Math.floor(i / WHAT.length)) % os.length]!]);
  }
  return out;
}

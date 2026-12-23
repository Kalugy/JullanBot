export const practicePrompts = {
  reading: [
    'Learning a language takes patience. I try to use English every day by reading, listening, and speaking. When I make a mistake, I write down a better way to express the same idea and practice it again.',
    'Last weekend, I visited a small market near my home. I spoke with a shop owner, asked about local food, and learned how people prepare it. The conversation was simple, but it helped me feel more confident.',
    'Good communication is more than using perfect grammar. It also means listening carefully, asking clear questions, and explaining your ideas in a way that other people can understand.',
  ],
  improv: [
    'Describe a skill you would like to learn. Why does it interest you, and how would you practice it?',
    'Tell me about a time you solved an unexpected problem. What happened, what did you do, and what did you learn?',
    'If you could spend a day in any city, where would you go? Describe what you would do and why.',
  ],
};

export function nextPracticePrompt(mode, current = '') {
  const options = practicePrompts[mode] || practicePrompts.reading;
  const choices = options.filter(prompt => prompt !== current);
  return choices[Math.floor(Math.random() * choices.length)] || options[0];
}

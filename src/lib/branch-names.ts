const adjectives = [
  "big", "blue", "bold", "bright", "calm", "cold", "fast", "happy", "lazy",
  "loud", "quick", "quiet", "slick", "small", "soft", "swift", "tall", "warm",
  "wild", "wise", "cosy", "fancy", "fuzzy", "jolly", "merry", "nifty", "perky",
  "royal", "shiny", "tidy", "zippy",
];

const nouns = [
  "bird", "fish", "wolf", "fox", "bear", "owl", "eagle", "otter", "badger",
  "beaver", "falcon", "heron", "raven", "salmon", "trout", "finch", "goose",
  "lynx", "mink", "panda", "moose", "horse", "otter", "plover", "quail",
  "robin", "stork", "tiger", "viper", "wren", "zebra", "bison", "cobra",
  "dolphin", "jaguar", "panther", "bronzino",
];

/** Generate a random, legible branch name like "swift-fox" or "bold-eagle" */
export function generateRandomBranchName(): string {
  const a = adjectives[Math.floor(Math.random() * adjectives.length)];
  const n = nouns[Math.floor(Math.random() * nouns.length)];
  return `${a}-${n}`;
}

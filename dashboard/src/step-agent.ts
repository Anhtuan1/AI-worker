/** `03-next-js-react-native-developer-rev1.md` → the agent id. */
export function stepAgent(file: string): string | null {
  const m = /(?:^|\/)\d+-(.+?)(?:-rev\d+)?\.md$/.exec(file)
  return m ? m[1] : null
}

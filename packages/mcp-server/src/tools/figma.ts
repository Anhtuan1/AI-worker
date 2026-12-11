import { FigmaClient, type FigmaFileSummary } from '../integrations/figma.js'

export async function handleFigmaRead({ file }: { file: string }): Promise<FigmaFileSummary> {
  return FigmaClient.fromEnv().readFile(file)
}

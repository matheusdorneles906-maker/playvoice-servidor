// Remove o termo técnico "WebRTC" de textos vindos do servidor (ex.: tópico
// padrão de sala) para ele nunca aparecer na tela do usuário.
export function limparTextoVisivel(texto: string): string {
  return texto
    .replace(/\s*via WebRTC/gi, '')
    .replace(/\bWebRTC\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim();
}

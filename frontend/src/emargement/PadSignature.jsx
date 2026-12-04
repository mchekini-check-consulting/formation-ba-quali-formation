import { useRef } from 'react'

// SCRUM-252 (RG-E06) : signature au doigt ou à la souris dans un cadre. `onChange` reçoit l'image (PNG, data URL) dès
// qu'un trait est tracé, null après « Effacer ».
export function PadSignature({ onChange, libelle = 'Cadre de signature' }) {
  const cadre = useRef(null)
  const trace = useRef(false)

  function point(e) {
    const r = cadre.current.getBoundingClientRect()
    const echelle = cadre.current.width / (r.width || cadre.current.width)
    return [(e.clientX - r.left) * echelle, (e.clientY - r.top) * echelle]
  }
  function commencer(e) {
    e.preventDefault()
    cadre.current.setPointerCapture?.(e.pointerId)
    const ctx = cadre.current.getContext('2d')
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#111827'
    ctx.beginPath()
    ctx.moveTo(...point(e))
    trace.current = true
  }
  function tracer(e) {
    if (!trace.current) return
    const ctx = cadre.current.getContext('2d')
    ctx.lineTo(...point(e))
    ctx.stroke()
  }
  function finir() {
    if (!trace.current) return
    trace.current = false
    onChange(cadre.current.toDataURL('image/png'))
  }
  function effacer() {
    cadre.current.getContext('2d').clearRect(0, 0, cadre.current.width, cadre.current.height)
    onChange(null)
  }

  return (
    <div className="em-pad">
      <canvas ref={cadre} width={520} height={170} className="em-pad-cadre" aria-label={libelle} role="img"
        onPointerDown={commencer} onPointerMove={tracer} onPointerUp={finir} onPointerLeave={finir} />
      <button type="button" className="em-lien" onClick={effacer}>Effacer</button>
    </div>
  )
}

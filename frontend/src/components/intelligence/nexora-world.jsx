import { useReducedMotion } from 'framer-motion'
import { ArrowDownRight, ArrowRight, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ROUTE_PATHS } from '@/constants/route-paths'
import { CAREER_STAGES } from './career-stages'

const EMPTY_RECORDS = []
const JOURNEY_POSITIONS = [
  [-3.6, 0.2, 0.8],
  [-2.45, 1.55, -0.5],
  [-0.9, 1.05, 0.7],
  [0.85, -0.9, -0.65],
  [2.4, 0.95, 0.45],
  [3.7, -0.3, -0.6],
]
const JOURNEY_HEADLINES = [
  'Prepare with evidence. Improve with intelligence.',
  'Every answer becomes a signal you can use.',
  'Turn the next insight into your next interview.',
]
const TARGET_COLORS = {
  TCS: '#5bd7c5',
  Stripe: '#aa91ff',
  Vercel: '#f0bd70',
}

export function NexoraWorld({
  mode = 'journey',
  company = 'TCS',
  role = '',
  topics = [],
  activeStage = 'target',
  scrollProgress,
  onSelectStage,
  records = EMPTY_RECORDS,
  reportCount = 0,
  loading = false,
  error = '',
}) {
  const rootRef = useRef(null)
  const canvasHostRef = useRef(null)
  const sceneRef = useRef(null)
  const pointerRef = useRef(null)
  const rotationRef = useRef({ x: 0, y: 0, pointerX: 0, pointerY: 0 })
  const [sceneState, setSceneState] = useState('loading')
  const [selectedRecordId, setSelectedRecordId] = useState('')
  const [journeyStage, setJourneyStage] = useState(activeStage)
  const [worldChapter, setWorldChapter] = useState(0)
  const recordsRef = useRef(records)
  const selectedRecordIdRef = useRef(selectedRecordId)
  const companyRef = useRef(company)
  const activeStageRef = useRef(activeStage)
  const reducedMotion = useReducedMotion()
  const reducedMotionRef = useRef(reducedMotion)

  recordsRef.current = records
  selectedRecordIdRef.current = selectedRecordId
  companyRef.current = company
  activeStageRef.current = activeStage
  reducedMotionRef.current = reducedMotion

  const selectedRecord = useMemo(
    () => records.find((record) => record.id === selectedRecordId) || null,
    [records, selectedRecordId],
  )

  const interviewUrl = useMemo(() => {
    const params = new URLSearchParams()
    if (company) params.set('company', company)
    if (role) params.set('role', role)
    if (topics.length) params.set('topics', topics.join(', '))
    return `${ROUTE_PATHS.INTERVIEW}?${params.toString()}`
  }, [company, role, topics])

  useEffect(() => {
    if (mode !== 'history') return
    if (!records.some((record) => record.id === selectedRecordId)) {
      setSelectedRecordId(records[0]?.id || '')
    }
  }, [mode, records, selectedRecordId])

  useEffect(() => {
    setJourneyStage(activeStage)
  }, [activeStage])

  useEffect(() => {
    const root = rootRef.current
    const canvasHost = canvasHostRef.current
    if (!root || !canvasHost) return undefined

    let disposed = false
    let initialized = false
    let visible = false
    let frameId = 0
    let lastFrameTime = 0
    let renderer
    let scene
    let camera
    let THREE
    let raycaster
    let mouse
    let world
    let starField
    let core
    let coreMaterials = []
    let resizeObserver
    let interactiveNodes = []
    let recordGroups = []
    let recordGroup
    let target = { x: 0, y: 0, pointerX: 0, pointerY: 0, scroll: 0 }

    function disposeObject(object) {
      object.traverse((child) => {
        child.geometry?.dispose()
        if (Array.isArray(child.material)) child.material.forEach((material) => material.dispose())
        else child.material?.dispose()
      })
    }

    function clearGroup(group) {
      while (group?.children.length) {
        const child = group.children[group.children.length - 1]
        group.remove(child)
        disposeObject(child)
      }
    }

    function renderFrame(time) {
      frameId = 0
      if (disposed || !visible || document.hidden || !renderer) return

      const delta = lastFrameTime ? Math.min((time - lastFrameTime) / 1000, 0.05) : 0
      lastFrameTime = time
      const easing = reducedMotionRef.current ? 1 : 1 - Math.exp(-delta * 4.5)
      const scroll = reducedMotionRef.current ? 0 : target.scroll
      world.rotation.x += (target.x + (scroll - 0.5) * 0.12 - world.rotation.x) * easing
      world.rotation.y += (target.y + scroll * Math.PI * 0.78 - world.rotation.y) * easing
      world.position.x += ((mode === 'journey' && camera.aspect > 1 ? 1.65 : 0) - world.position.x) * easing
      camera.position.x += (target.pointerX * 0.26 - camera.position.x) * easing
      camera.position.y += (-target.pointerY * 0.2 - camera.position.y) * easing
      camera.position.z += ((12.1 + (camera.aspect < 0.8 ? (0.8 - camera.aspect) * 5 : 0)) - camera.position.z) * easing
      if (!reducedMotionRef.current) {
        world.rotation.y += delta * 0.045
        starField.rotation.y += delta * 0.006
      }
      renderer.render(scene, camera)

      if (!reducedMotionRef.current) frameId = requestAnimationFrame(renderFrame)
    }

    function requestRender() {
      if (disposed || !visible || document.hidden || !renderer) return
      if (reducedMotionRef.current) {
        renderFrame(performance.now())
      } else if (!frameId) {
        frameId = requestAnimationFrame(renderFrame)
      }
    }

    function stopRender() {
      if (frameId) cancelAnimationFrame(frameId)
      frameId = 0
      lastFrameTime = 0
    }

    function setRecordSelection(id) {
      recordGroups.forEach((group) => {
        const selected = group.userData.recordId === id
        group.scale.setScalar(selected ? 1.45 : 1)
      })
      requestRender()
    }

    function rebuildRecords(THREE, recordsToShow) {
      if (!recordGroup) return
      clearGroup(recordGroup)
      recordGroups = []
      interactiveNodes = interactiveNodes.filter((node) => node.userData.kind !== 'record')
      if (!recordsToShow.length) {
        requestRender()
        return
      }

      const count = recordsToShow.length
      const goldenAngle = Math.PI * (3 - Math.sqrt(5))
      const nodeColor = new THREE.Color(getComputedStyle(root).getPropertyValue('--accent').trim() || '#d7a958')
      recordsToShow.forEach((record, index) => {
        const fraction = (index + 0.5) / count
        const y = 1 - fraction * 2
        const spread = Math.sqrt(Math.max(0, 1 - y * y))
        const angle = index * goldenAngle
        const radius = count === 1 ? 2.35 : 2.35 + (index % 3) * 0.22
        const position = new THREE.Vector3(
          count === 1 ? 2.35 : Math.cos(angle) * spread * radius,
          count === 1 ? 0.58 : y * radius,
          count === 1 ? 0.2 : Math.sin(angle) * spread * radius,
        )
        const group = new THREE.Group()
        group.position.copy(position)
        group.userData.recordId = record.id
        const size = record.score === null ? 0.19 : 0.16 + record.score / 650
        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(size, 24, 18),
          new THREE.MeshPhysicalMaterial({
            color: nodeColor,
            emissive: nodeColor,
            emissiveIntensity: 0.58,
            metalness: 0.2,
            roughness: 0.3,
          }),
        )
        marker.userData.kind = 'record'
        marker.userData.recordId = record.id
        group.add(marker)
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(size * 1.8, 0.009, 6, 48),
          new THREE.MeshBasicMaterial({ color: nodeColor, transparent: true, opacity: 0.72 }),
        )
        halo.rotation.x = Math.PI / 2.4
        group.add(halo)
        const connector = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), position]),
          new THREE.LineBasicMaterial({ color: nodeColor, transparent: true, opacity: 0.18 }),
        )
        recordGroup.add(connector, group)
        interactiveNodes.push(marker)
        recordGroups.push(group)
      })
      setRecordSelection(selectedRecordIdRef.current)
      requestRender()
    }

    function pickNode(clientX, clientY) {
      if (!renderer || !camera || !root) return null
      const bounds = root.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return null
      mouse.set(
        ((clientX - bounds.left) / bounds.width) * 2 - 1,
        -((clientY - bounds.top) / bounds.height) * 2 + 1,
      )
      raycaster.setFromCamera(mouse, camera)
      const hit = raycaster.intersectObjects(interactiveNodes, false)[0]
      return hit?.object?.userData || null
    }

    function resize() {
      if (!renderer || !camera) return
      const { width, height } = canvasHost.getBoundingClientRect()
      if (!width || !height) return
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      requestRender()
    }

    async function initialize() {
      if (initialized || disposed) return
      initialized = true
      try {
        THREE = await import('three')
        if (disposed) return
        raycaster = new THREE.Raycaster()
        mouse = new THREE.Vector2()

        scene = new THREE.Scene()
        scene.fog = new THREE.FogExp2(0x05080d, 0.024)
        camera = new THREE.PerspectiveCamera(39, 1, 0.1, 100)
        camera.position.set(0, 0, 12.1)
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6))
        renderer.setClearColor(0x000000, 0)
        renderer.outputColorSpace = THREE.SRGBColorSpace
        renderer.domElement.className = 'nexora-world__canvas'
        renderer.domElement.setAttribute('aria-hidden', 'true')
        canvasHost.appendChild(renderer.domElement)

        const styles = getComputedStyle(root)
        const primary = new THREE.Color(styles.getPropertyValue('--accent').trim() || '#d7a958')
        const secondary = new THREE.Color(TARGET_COLORS[companyRef.current] || styles.getPropertyValue('--accent-2').trim() || '#66c9bb')
        scene.add(new THREE.AmbientLight(0x8293aa, 1.4))
        const keyLight = new THREE.PointLight(secondary, 28, 20)
        keyLight.position.set(-2.5, 2.4, 4)
        scene.add(keyLight)

        world = new THREE.Group()
        scene.add(world)
        core = new THREE.Group()
        world.add(core)
        const coreSurface = new THREE.Mesh(
          new THREE.SphereGeometry(1.16, 56, 40),
          new THREE.MeshPhysicalMaterial({
            color: secondary,
            emissive: secondary,
            emissiveIntensity: 0.34,
            metalness: 0.38,
            roughness: 0.26,
            transparent: true,
            opacity: 0.66,
          }),
        )
        const coreWire = new THREE.Mesh(
          new THREE.IcosahedronGeometry(1.36, 3),
          new THREE.MeshBasicMaterial({ color: primary, wireframe: true, transparent: true, opacity: 0.23 }),
        )
        const coreGrid = new THREE.Mesh(
          new THREE.SphereGeometry(1.44, 28, 20),
          new THREE.MeshBasicMaterial({ color: secondary, wireframe: true, transparent: true, opacity: 0.11 }),
        )
        const coreSignal = new THREE.Mesh(
          new THREE.SphereGeometry(0.13, 24, 16),
          new THREE.MeshBasicMaterial({ color: primary }),
        )
        core.add(coreSurface, coreWire, coreGrid, coreSignal)
        coreMaterials = [coreSurface.material, coreWire.material, coreGrid.material, keyLight]

        const ringSpecs = [
          [2.65, 0.007, 0.28, 0.35, secondary],
          [3.15, 0.005, 0.4, -0.7, primary],
          [3.7, 0.004, 0.82, 0.9, secondary],
        ]
        ringSpecs.forEach(([radius, thickness, tilt, turn, color]) => {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(radius, thickness, 6, 180),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.62 }),
          )
          ring.rotation.set(tilt, turn, 0)
          world.add(ring)
        })

        const starPositions = []
        for (let index = 0; index < 1100; index += 1) {
          starPositions.push(
            (Math.random() - 0.5) * 28,
            (Math.random() - 0.5) * 17,
            (Math.random() - 0.5) * 16 - 4,
          )
        }
        const starGeometry = new THREE.BufferGeometry()
        starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3))
        starField = new THREE.Points(
          starGeometry,
          new THREE.PointsMaterial({ color: secondary, size: 0.024, transparent: true, opacity: 0.72, sizeAttenuation: true }),
        )
        scene.add(starField)

        if (mode === 'journey') {
          const path = new THREE.CatmullRomCurve3(JOURNEY_POSITIONS.map((position) => new THREE.Vector3(...position)))
          world.add(new THREE.Mesh(
            new THREE.TubeGeometry(path, 240, 0.014, 7, false),
            new THREE.MeshBasicMaterial({ color: secondary, transparent: true, opacity: 0.3 }),
          ))
          JOURNEY_POSITIONS.forEach((position, index) => {
            const stage = CAREER_STAGES[index]
            const group = new THREE.Group()
            group.position.set(...position)
            group.userData.stageId = stage.id
            const node = new THREE.Mesh(
              new THREE.SphereGeometry(0.19, 24, 18),
              new THREE.MeshPhysicalMaterial({
                color: index === 0 ? primary : secondary,
                emissive: index === 0 ? primary : secondary,
                emissiveIntensity: 0.72,
                metalness: 0.16,
                roughness: 0.28,
              }),
            )
            node.userData.kind = 'stage'
            node.userData.stageId = stage.id
            group.add(node)
            const halo = new THREE.Mesh(
              new THREE.TorusGeometry(0.31, 0.009, 6, 48),
              new THREE.MeshBasicMaterial({ color: secondary, transparent: true, opacity: 0.76 }),
            )
            halo.rotation.x = Math.PI / 2
            group.add(halo)
            world.add(group)
            interactiveNodes.push(node)
          })
        } else {
          recordGroup = new THREE.Group()
          world.add(recordGroup)
          rebuildRecords(THREE, recordsRef.current)
        }

        sceneRef.current = {
          THREE,
          target,
          pickNode,
          requestRender,
          rebuildRecords: (nextRecords) => rebuildRecords(THREE, nextRecords),
          setRecordSelection,
          setPalette(nextCompany) {
            const color = new THREE.Color(TARGET_COLORS[nextCompany] || styles.getPropertyValue('--accent-2').trim() || '#66c9bb')
            coreMaterials[0].color.copy(color)
            coreMaterials[0].emissive.copy(color)
            coreMaterials[2].color.copy(color)
            coreMaterials[3].color.copy(color)
            keyLight.color.copy(color)
          },
          setStageSelection(nextStage) {
            const stageIndex = CAREER_STAGES.findIndex((stage) => stage.id === nextStage)
            interactiveNodes.forEach((node) => {
              if (node.userData.kind !== 'stage') return
              const isSelected = node.userData.stageId === nextStage
              const material = node.material
              const color = isSelected || CAREER_STAGES.findIndex((stage) => stage.id === node.userData.stageId) <= stageIndex
                ? primary
                : secondary
              material.color.copy(color)
              material.emissive.copy(color)
              material.emissiveIntensity = isSelected ? 1.2 : 0.62
            })
            requestRender()
          },
        }
        sceneRef.current.setStageSelection(activeStageRef.current)
        target.x = rotationRef.current.x
        target.y = rotationRef.current.y
        setSceneState('ready')

        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resize)
          resizeObserver.observe(canvasHost)
        } else {
          window.addEventListener('resize', resize)
        }
        resize()
        requestRender()
      } catch {
        if (!disposed) setSceneState('fallback')
        if (scene) disposeObject(scene)
        renderer?.dispose()
        renderer?.forceContextLoss()
        renderer?.domElement.remove()
        renderer = undefined
      }
    }

    function visibilityChanged() {
      if (document.hidden) stopRender()
      else requestRender()
    }

    const intersectionObserver = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting
        if (visible) initialize()
        else stopRender()
      }, { rootMargin: '100px' })
      : null
    if (intersectionObserver) intersectionObserver.observe(root)
    else {
      visible = true
      initialize()
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    const unsubscribe = scrollProgress?.on('change', (progress) => {
      target.scroll = progress
      const chapter = Math.min(2, Math.floor(progress * 3))
      setWorldChapter((current) => current === chapter ? current : chapter)
      requestRender()
    })
    if (scrollProgress) {
      target.scroll = scrollProgress.get()
      setWorldChapter(Math.min(2, Math.floor(target.scroll * 3)))
    }

    return () => {
      disposed = true
      stopRender()
      intersectionObserver?.disconnect()
      resizeObserver?.disconnect()
      if (!resizeObserver) window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', visibilityChanged)
      unsubscribe?.()
      sceneRef.current = null
      if (scene) disposeObject(scene)
      renderer?.dispose()
      renderer?.forceContextLoss()
      renderer?.domElement.remove()
    }
  }, [mode, scrollProgress])

  useEffect(() => {
    sceneRef.current?.rebuildRecords?.(records)
  }, [records])

  useEffect(() => {
    sceneRef.current?.setRecordSelection?.(selectedRecordId)
  }, [selectedRecordId])

  useEffect(() => {
    sceneRef.current?.setStageSelection?.(activeStage)
  }, [activeStage])

  useEffect(() => {
    sceneRef.current?.setPalette?.(company)
  }, [company])

  useEffect(() => {
    sceneRef.current?.requestRender?.()
  }, [reducedMotion])

  function updateRotation(next) {
    rotationRef.current = { ...rotationRef.current, ...next }
    if (sceneRef.current) {
      Object.assign(sceneRef.current.target, rotationRef.current)
      sceneRef.current.requestRender()
    }
  }

  function handlePointerDown(event) {
    if (event.target.closest('button, a, input, select')) return
    pointerRef.current = { x: event.clientX, y: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event) {
    if (pointerRef.current) {
      const deltaX = event.clientX - pointerRef.current.x
      const deltaY = event.clientY - pointerRef.current.y
      pointerRef.current.moved ||= Math.abs(deltaX) + Math.abs(deltaY) > 4
      pointerRef.current.x = event.clientX
      pointerRef.current.y = event.clientY
      updateRotation({ x: rotationRef.current.x + deltaY * 0.006, y: rotationRef.current.y + deltaX * 0.006 })
      return
    }

    const bounds = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - bounds.left) / bounds.width - 0.5
    const y = (event.clientY - bounds.top) / bounds.height - 0.5
    updateRotation({ pointerX: x, pointerY: y })
    const hit = sceneRef.current?.pickNode?.(event.clientX, event.clientY)
    event.currentTarget.style.cursor = hit ? 'pointer' : 'grab'
  }

  function handlePointerUp(event) {
    const pointer = pointerRef.current
    pointerRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (!pointer || pointer.moved || event.target.closest('button, a, input, select')) return
    const hit = sceneRef.current?.pickNode?.(event.clientX, event.clientY)
    if (hit?.recordId) setSelectedRecordId(hit.recordId)
    if (hit?.stageId) {
      setJourneyStage(hit.stageId)
      onSelectStage?.(hit.stageId)
    }
  }

  function handlePointerLeave() {
    if (!pointerRef.current) updateRotation({ pointerX: 0, pointerY: 0 })
  }

  function handleKeyboard(event) {
    if (event.target.closest('button, a, input, select')) return
    const next = { ...rotationRef.current }
    if (event.key === 'ArrowLeft') next.y -= 0.14
    else if (event.key === 'ArrowRight') next.y += 0.14
    else if (event.key === 'ArrowUp') next.x -= 0.14
    else if (event.key === 'ArrowDown') next.x += 0.14
    else if (event.key === 'Home') {
      next.x = 0
      next.y = 0
    } else return
    event.preventDefault()
    updateRotation(next)
  }

  function selectStage(stageId) {
    setJourneyStage(stageId)
    onSelectStage?.(stageId)
  }

  const stageIndex = Math.max(0, CAREER_STAGES.findIndex((stage) => stage.id === journeyStage))
  const headlineIndex = worldChapter
  const targetLabel = [company, role].filter(Boolean).join(' / ')

  return (
    <div
      ref={rootRef}
      className={`nexora-world nexora-world--${mode} ${sceneState === 'ready' ? 'is-ready' : ''}`}
      role="group"
      tabIndex={0}
      aria-label="Interactive Nexora 3D world. Drag to rotate, use arrow keys to explore, or select a visible signal."
      style={{ '--world-color': TARGET_COLORS[company] || undefined }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onKeyDown={handleKeyboard}
    >
      <div ref={canvasHostRef} className="nexora-world__canvas-host" aria-hidden="true" />
      {sceneState !== 'ready' && (
        <div className="nexora-world__fallback" aria-hidden="true">
          <div className="nexora-world__fallback-orbit nexora-world__fallback-orbit--one" />
          <div className="nexora-world__fallback-orbit nexora-world__fallback-orbit--two" />
          <div className="nexora-world__fallback-orbit nexora-world__fallback-orbit--three" />
          <div className="nexora-world__fallback-core"><span /></div>
          <span className="nexora-world__fallback-node nexora-world__fallback-node--one" />
          <span className="nexora-world__fallback-node nexora-world__fallback-node--two" />
          <span className="nexora-world__fallback-node nexora-world__fallback-node--three" />
        </div>
      )}
      <div className="nexora-world__hud">
        <div>
          <span className="nexora-world__eyebrow">NEXORA / {mode === 'journey' ? 'CAREER UNIVERSE' : 'PREPARATION UNIVERSE'}</span>
          <p>{sceneState === 'fallback' ? '3D unavailable · interactive map active' : 'Drag to rotate · scroll to travel · select a signal'}</p>
        </div>
        <button
          type="button"
          className="nexora-world__reset"
          onClick={() => updateRotation({ x: 0, y: 0, pointerX: 0, pointerY: 0 })}
          aria-label="Reset 3D world view"
        >
          <RotateCcw size={15} />
        </button>
      </div>

      {mode === 'journey' ? (
        <>
          <div className="nexora-world__journey-copy">
            <p className="nexora-world__eyebrow">A preparation system that remembers</p>
            <h1 key={headlineIndex}>{JOURNEY_HEADLINES[headlineIndex]}</h1>
            <p className="nexora-world__description">Company context, interview evidence and your next practice step connected in one living loop.</p>
            <div className="nexora-world__target">
              <span className="nexora-world__target-dot" />
              <span>{targetLabel || 'Choose a company and role'}</span>
            </div>
            <div className="nexora-world__actions">
              <Link to={interviewUrl} className="nexora-world__primary-action">
                Start this interview <ArrowRight size={16} />
              </Link>
              <a href="#target" className="nexora-world__secondary-action">
                Choose a target <ArrowDownRight size={15} />
              </a>
            </div>
          </div>
          <div className="nexora-world__journey-stage">
            <span className="nexora-world__stage-count">0{stageIndex + 1} <i>/ 06</i></span>
            <span className="nexora-world__stage-name">{CAREER_STAGES[stageIndex].label}</span>
            <div className="nexora-world__stage-list" aria-label="Explore the Nexora preparation loop">
              {CAREER_STAGES.map((stage, index) => (
                <button
                  type="button"
                  key={stage.id}
                  className={stage.id === journeyStage ? 'is-active' : ''}
                  onClick={() => selectStage(stage.id)}
                  aria-label={`Go to ${stage.label} stage`}
                  aria-current={stage.id === journeyStage ? 'step' : undefined}
                >
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  {stage.label}
                </button>
              ))}
            </div>
          </div>
          <div className="nexora-world__scroll-cue" aria-hidden="true"><span />Scroll into the system</div>
        </>
      ) : (
        <>
          <div className="nexora-world__history-heading">
            <div>
              <p className="nexora-world__eyebrow">Your saved preparation · live account data</p>
              <h2>Your interview universe.</h2>
            </div>
            <div className="nexora-world__history-counts">
              <span><strong>{records.length}</strong> interviews</span>
              <span><strong>{reportCount}</strong> reports</span>
            </div>
          </div>
          <div className="nexora-world__record-panel" aria-live="polite">
            {loading ? <p>Syncing your saved preparation…</p> : error ? <p>{error}</p> : selectedRecord ? (
              <>
                <span className="nexora-world__eyebrow">Selected signal</span>
                <h3>{selectedRecord.company}</h3>
                <p>{selectedRecord.role}</p>
                <div className="nexora-world__record-meta">
                  <span>{selectedRecord.score === null ? 'Score pending' : `${selectedRecord.score}% technical relevance`}</span>
                  <span>{selectedRecord.status}</span>
                </div>
                <Link to={`${ROUTE_PATHS.INTERVIEW}/${selectedRecord.id}`} className="nexora-world__primary-action">
                  Open saved interview <ArrowRight size={15} />
                </Link>
              </>
            ) : (
              <>
                <span className="nexora-world__eyebrow">{error ? 'History unavailable' : 'Your first signal starts here'}</span>
                <h3>{error || (loading ? 'Loading saved interviews' : 'No interviews saved yet')}</h3>
                {!error && !loading ? (
                  <>
                    <p>Complete an interview and this world will map your real preparation history.</p>
                    <Link to={ROUTE_PATHS.INTERVIEW} className="nexora-world__primary-action">
                      Start an interview <ArrowRight size={15} />
                    </Link>
                  </>
                ) : null}
              </>
            )}
          </div>
          {records.length > 0 && (
            <div className="nexora-world__record-list" aria-label="Saved interviews">
              {records.map((record, index) => (
                <button
                  type="button"
                  key={record.id}
                  className={record.id === selectedRecordId ? 'is-active' : ''}
                  onClick={() => setSelectedRecordId(record.id)}
                  aria-pressed={record.id === selectedRecordId}
                >
                  <span className="nexora-world__record-index">{String(index + 1).padStart(2, '0')}</span>
                  <span>{record.company}</span>
                  <small>{record.role}</small>
                  <b>{record.score === null ? '—' : `${record.score}%`}</b>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

import React, { useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import {
  Circle as CircleIcon,
  Download,
  Eraser,
  Lock,
  Minus,
  PenTool,
  Square,
  Trash2,
  Undo2,
  Unlock
} from 'lucide-react';
import { WhiteboardStroke } from '../../types/attendmark';

interface CollaborativeWhiteboardProps {
  strokes: WhiteboardStroke[];
  canDraw: boolean;
  isHost: boolean;
  allowStudentDraw: boolean;
  authorId: string;
  onToggleStudentDraw?: (allow: boolean) => void;
  onCommitStrokes: (nextStrokes: WhiteboardStroke[]) => void;
  onBroadcastPreview?: (stroke: WhiteboardStroke) => void;
}

const COLORS = ['#0F172A', '#4F46E5', '#DC2626', '#16A34A', '#D97706'];
const WIDTHS = [2, 4, 8];

export const CollaborativeWhiteboard: React.FC<CollaborativeWhiteboardProps> = ({
  strokes,
  canDraw,
  isHost,
  allowStudentDraw,
  authorId,
  onToggleStudentDraw,
  onCommitStrokes,
  onBroadcastPreview
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const layerRef = useRef<Konva.Layer | null>(null);
  const strokesRef = useRef<WhiteboardStroke[]>(strokes);
  const activeStrokeRef = useRef<WhiteboardStroke | null>(null);
  const isDrawingRef = useRef(false);

  const [tool, setTool] = useState<WhiteboardStroke['tool']>('pen');
  const [color, setColor] = useState('#0F172A');
  const [strokeWidth, setStrokeWidth] = useState(4);

  const toolRef = useRef(tool);
  const colorRef = useRef(color);
  const widthRef = useRef(strokeWidth);
  const canDrawRef = useRef(canDraw);

  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);
  useEffect(() => {
    colorRef.current = color;
  }, [color]);
  useEffect(() => {
    widthRef.current = strokeWidth;
  }, [strokeWidth]);
  useEffect(() => {
    canDrawRef.current = canDraw;
  }, [canDraw]);

  const renderAllStrokes = (list: WhiteboardStroke[]) => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.destroyChildren();

    list.forEach((s) => {
      const strokeColor = s.tool === 'eraser' ? '#FFFFFF' : s.color;
      const strokeW = s.tool === 'eraser' ? Math.max(14, s.strokeWidth * 3) : s.strokeWidth;
      if (s.tool === 'pen' || s.tool === 'eraser' || s.tool === 'line') {
        layer.add(
          new Konva.Line({
            points: s.points,
            stroke: strokeColor,
            strokeWidth: strokeW,
            lineCap: 'round',
            lineJoin: 'round',
            tension: s.tool === 'line' ? 0 : 0.4
          })
        );
      } else if (s.tool === 'rect' && s.points.length >= 4) {
        const [x1, y1, x2, y2] = s.points;
        layer.add(
          new Konva.Rect({
            x: Math.min(x1, x2),
            y: Math.min(y1, y2),
            width: Math.abs(x2 - x1),
            height: Math.abs(y2 - y1),
            stroke: strokeColor,
            strokeWidth: strokeW,
            cornerRadius: 4
          })
        );
      } else if (s.tool === 'circle' && s.points.length >= 4) {
        const [x1, y1, x2, y2] = s.points;
        const radius = Math.hypot(x2 - x1, y2 - y1);
        layer.add(
          new Konva.Circle({
            x: x1,
            y: y1,
            radius,
            stroke: strokeColor,
            strokeWidth: strokeW
          })
        );
      }
    });

    layer.batchDraw();
  };

  useEffect(() => {
    strokesRef.current = strokes;
    if (!isDrawingRef.current) {
      renderAllStrokes(strokes);
    }
  }, [strokes]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const width = el.clientWidth || 800;
    const height = el.clientHeight || 480;

    const stage = new Konva.Stage({
      container: el,
      width,
      height
    });
    const layer = new Konva.Layer();
    stage.add(layer);
    stageRef.current = stage;
    layerRef.current = layer;

    renderAllStrokes(strokesRef.current);

    const handleResize = () => {
      if (!containerRef.current || !stageRef.current) return;
      stageRef.current.width(containerRef.current.clientWidth || 800);
      stageRef.current.height(containerRef.current.clientHeight || 480);
      renderAllStrokes(strokesRef.current);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(el);

    stage.on('pointerdown', () => {
      if (!canDrawRef.current) return;
      const pos = stage.getPointerPosition();
      if (!pos) return;
      isDrawingRef.current = true;
      const currentTool = toolRef.current;
      const newStroke: WhiteboardStroke = {
        id: `stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool: currentTool,
        color: colorRef.current,
        strokeWidth: widthRef.current,
        points:
          currentTool === 'pen' || currentTool === 'eraser'
            ? [pos.x, pos.y]
            : [pos.x, pos.y, pos.x, pos.y],
        authorId
      };
      activeStrokeRef.current = newStroke;
      renderAllStrokes([...strokesRef.current, newStroke]);
    });

    stage.on('pointermove', () => {
      if (!isDrawingRef.current || !activeStrokeRef.current) return;
      const pos = stage.getPointerPosition();
      if (!pos) return;
      const active = activeStrokeRef.current;
      if (active.tool === 'pen' || active.tool === 'eraser') {
        active.points = [...active.points, pos.x, pos.y];
      } else {
        active.points = [active.points[0], active.points[1], pos.x, pos.y];
      }
      renderAllStrokes([...strokesRef.current, active]);
    });

    const finishStroke = () => {
      if (!isDrawingRef.current || !activeStrokeRef.current) return;
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      isDrawingRef.current = false;
      const next = [...strokesRef.current, finished].slice(-500);
      strokesRef.current = next;
      onBroadcastPreview?.(finished);
      onCommitStrokes(next);
    };

    stage.on('pointerup', finishStroke);
    stage.on('pointerleave', finishStroke);

    return () => {
      resizeObserver.disconnect();
      stage.destroy();
      stageRef.current = null;
      layerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUndo = () => {
    if (!canDraw || strokesRef.current.length === 0) return;
    const next = strokesRef.current.slice(0, -1);
    strokesRef.current = next;
    renderAllStrokes(next);
    onCommitStrokes(next);
  };

  const handleClear = () => {
    if (!isHost) return;
    strokesRef.current = [];
    renderAllStrokes([]);
    onCommitStrokes([]);
  };

  const handleDownloadPng = () => {
    if (!stageRef.current) return;
    const dataUrl = stageRef.current.toDataURL({ pixelRatio: 2 });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `attendmark_whiteboard_${Date.now()}.png`;
    a.click();
  };

  return (
    <div className="flex flex-col h-full w-full bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
      {/* Toolbar */}
      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center flex-wrap gap-1.5">
          {[
            { id: 'pen' as const, icon: <PenTool className="w-3.5 h-3.5" />, label: 'Pen' },
            { id: 'line' as const, icon: <Minus className="w-3.5 h-3.5" />, label: 'Line' },
            { id: 'rect' as const, icon: <Square className="w-3.5 h-3.5" />, label: 'Box' },
            { id: 'circle' as const, icon: <CircleIcon className="w-3.5 h-3.5" />, label: 'Circle' },
            { id: 'eraser' as const, icon: <Eraser className="w-3.5 h-3.5" />, label: 'Eraser' }
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={!canDraw}
              onClick={() => setTool(item.id)}
              title={item.label}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1 transition whitespace-nowrap disabled:opacity-40 ${
                tool === item.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.icon}
              <span className="hidden sm:inline">{item.label}</span>
            </button>
          ))}

          <div className="h-5 w-px bg-slate-200 mx-1" />

          <div className="flex items-center space-x-1">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                disabled={!canDraw}
                onClick={() => setColor(c)}
                className={`w-5 h-5 rounded-full border-2 transition disabled:opacity-40 ${
                  color === c ? 'border-indigo-500 scale-110' : 'border-white shadow-sm'
                }`}
                style={{ backgroundColor: c }}
                title={`Color ${c}`}
              />
            ))}
          </div>

          <div className="h-5 w-px bg-slate-200 mx-1" />

          <div className="flex items-center space-x-1">
            {WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                disabled={!canDraw}
                onClick={() => setStrokeWidth(w)}
                className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold transition disabled:opacity-40 ${
                  strokeWidth === w
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                {w}px
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center space-x-1.5">
          {!canDraw && (
            <span className="text-[11px] font-semibold text-slate-500 px-2">View Only</span>
          )}
          {isHost && onToggleStudentDraw && (
            <button
              type="button"
              onClick={() => onToggleStudentDraw(!allowStudentDraw)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1 border transition whitespace-nowrap ${
                allowStudentDraw
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
              title="Toggle whether students can draw on the whiteboard"
            >
              {allowStudentDraw ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{allowStudentDraw ? 'Students Can Draw' : 'Host-Only Draw'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={!canDraw || strokes.length === 0}
            onClick={handleUndo}
            className="p-1.5 bg-white border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40 transition"
            title="Undo Last Stroke"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          {isHost && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1.5 bg-white border border-rose-200 rounded-lg text-rose-600 hover:bg-rose-50 transition"
              title="Clear Whiteboard"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadPng}
            className="p-1.5 bg-white border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-100 transition"
            title="Export Whiteboard PNG"
          >
            <Download className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Canvas Surface */}
      <div
        ref={containerRef}
        className={`flex-1 w-full bg-white relative touch-none ${
          canDraw ? 'cursor-crosshair' : 'cursor-default'
        }`}
      />
    </div>
  );
};

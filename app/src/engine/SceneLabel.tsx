import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import type { ThreeElements } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { CanvasTexture, SRGBColorSpace, Vector3 } from 'three';
import type { Position } from './map';

type LabelEvents = Pick<ThreeElements['mesh'], 'onClick' | 'onPointerOver' | 'onPointerOut' | 'userData'>;

type SceneLabelProps = LabelEvents & {
  position: Position;
  name: string;
  caption?: string;
  details?: string[];
  color?: string;
  visible?: boolean;
  hovered: boolean;
  replaceOnHover?: boolean;
  scale?: number;
  detailsBelow?: boolean;
  screenSpace?: boolean;
  rotation?: [number, number, number];
  heading?: number;
  verticalAligned?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
};

function makeLabelTexture(name: string, color: string, caption?: string) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const font = '600 40px system-ui, sans-serif';
  const captionFont = '600 34px system-ui, sans-serif';
  context.font = font;
  const nameWidth = context.measureText(name).width;
  context.font = captionFont;
  const captionWidth = caption ? context.measureText(caption).width : 0;
  canvas.width = Math.ceil(Math.max(nameWidth, captionWidth)) + 24;
  canvas.height = caption ? 98 : 58;
  context.font = font;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = 'rgba(13, 23, 38, 0.75)';
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 10);
  context.fill();
  context.fillStyle = color;
  context.fillText(name, canvas.width / 2, 29);
  if (caption) {
    context.font = captionFont;
    context.fillStyle = '#ffd494';
    context.fillText(caption, canvas.width / 2, 72);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return { texture, aspectRatio: canvas.width / canvas.height };
}

function DepthLabel({ name, color, caption, height, hideText, leading, trailing, ...events }: LabelEvents & {
  name: string; color: string; caption?: string; height: number; hideText: boolean; leading?: ReactNode; trailing?: ReactNode;
}) {
  const { texture, aspectRatio } = useMemo(() => makeLabelTexture(name, color, caption), [name, color, caption]);
  useEffect(() => () => texture.dispose(), [texture]);

  const width = height * aspectRatio;
  const attachmentOffset = width / 2 + 0.14;
  return (
    <>
      <mesh {...events}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={texture} visible={!hideText} transparent depthWrite={false} toneMapped={false} fog={false} />
      </mesh>
      {leading && <group position={[-attachmentOffset, 0, 0]}>{leading}</group>}
      {trailing && <group position={[attachmentOffset, 0, 0]}>{trailing}</group>}
    </>
  );
}

export function SceneLabel({ position, name, caption, details = [], color = '#edf5ff', visible = true, hovered, replaceOnHover = false,
  scale = 1, detailsBelow = false, screenSpace = false, rotation = [-Math.PI / 7, 0, 0], heading = 0, verticalAligned = false, leading, trailing, ...events }: SceneLabelProps) {
  const invalidate = useThree(state => state.invalidate);
  const tooltip = useRef<HTMLSpanElement | null>(null);
  // Drei mounts the HTML in a separate React root.
  const onDetailsMount = useCallback((element: HTMLSpanElement | null) => {
    tooltip.current = element;
    if (element) invalidate();
  }, [invalidate]);
  const screenPosition = useCallback<NonNullable<ComponentProps<typeof Html>['calculatePosition']>>((object, camera, size) => {
    const anchor = new Vector3().setFromMatrixPosition(object.matrixWorld).project(camera);
    const x = (anchor.x + 1) * size.width / 2;
    const y = (1 - anchor.y) * size.height / 2;
    const width = tooltip.current?.offsetWidth ?? 0;
    const height = tooltip.current?.offsetHeight ?? 0;
    const top = y >= height + 13 ? y - height - 7 : y + 7;
    return [Math.max(6, Math.min(x - width / 2, size.width - width - 6)),
      Math.max(6, Math.min(top, size.height - height - 6))];
  }, []);
  const height = (caption ? 1.28 : 0.76) * scale;
  const arrowClearance = leading || trailing ? 1.25 : 0;
  const detailClearance = 0.95 + details.length * 0.42;
  const offset = (visible ? height / 2 : 0) + detailClearance;
  const detailOffset = detailsBelow ? -offset : visible && !replaceOnHover ? offset + arrowClearance : 0;
  return (
    <group position={position} rotation={verticalAligned ? [0, heading, 0] : rotation}>
      <group rotation={verticalAligned ? [0, 0, 0] : [0, heading, 0]}>
        {visible && (
          <DepthLabel name={name} color={color} caption={caption} height={height} hideText={replaceOnHover && hovered}
            leading={leading} trailing={trailing} {...events} />
        )}
        {hovered && (
          <Html position={[0, detailOffset, 0.04]} transform={!screenSpace} pointerEvents="none"
            distanceFactor={screenSpace ? undefined : detailsBelow ? 20 : 30}
            calculatePosition={screenSpace ? screenPosition : undefined}
            zIndexRange={[9, 9]} wrapperClass="scene-hover-anchor">
            <span className={screenSpace ? 'scene-hover-label pod-hover-label' : 'scene-hover-label'} ref={onDetailsMount}>
              <strong style={{ color }}>{name}</strong>
              {details.map(detail => <small key={detail}>{detail}</small>)}
            </span>
          </Html>
        )}
      </group>
    </group>
  );
}

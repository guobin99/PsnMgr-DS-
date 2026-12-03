import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { Alert, Button, Modal, Space, Spin } from 'antd';
import { CameraOutlined, CheckOutlined, ReloadOutlined } from '@ant-design/icons';

/** 与后端 5MB 源图限制保持一致；实际照片由 uploadCardFace 接口再压缩、审核。 */
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const CAPTURE_WIDTH = 640;
const CAPTURE_HEIGHT = 480;

type CaptureResult = boolean | void | Promise<boolean | void>;

export interface FaceCaptureModalProps {
  open: boolean;
  personName?: string | null;
  personNo?: string | null;
  uploading?: boolean;
  onCancel: () => void;
  /** 返回 false 表示保存未成功，弹窗保留照片供重拍或重试。 */
  onCapture: (file: File) => CaptureResult;
}

const containerStyle: CSSProperties = {
  position: 'relative',
  width: '100%',
  overflow: 'hidden',
  borderRadius: 8,
  border: '1px solid #d0d5dd',
  background: '#101828',
};

const mediaStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  aspectRatio: '4 / 3',
  objectFit: 'cover',
  background: '#101828',
};

const guideStyle: CSSProperties = {
  position: 'absolute',
  left: '50%',
  top: '50%',
  width: '38%',
  height: '72%',
  transform: 'translate(-50%, -50%)',
  border: '2px dashed rgba(255, 255, 255, 0.75)',
  borderRadius: '50%',
  boxShadow: '0 0 0 9999px rgba(16, 24, 40, 0.18)',
  pointerEvents: 'none',
};

const overlayStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 8,
  color: '#fff',
  background: 'rgba(16, 24, 40, 0.58)',
  fontSize: 13,
};

const hintStyle: CSSProperties = { color: '#667085', fontSize: 12, lineHeight: 1.6 };

function cameraErrorMessage(error: unknown): string {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return '摄像头权限被拒绝，请在浏览器地址栏允许访问本机摄像头后重试。';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return '未检测到可用摄像头，请连接设备后重试。';
    case 'NotReadableError':
    case 'TrackStartError':
      return '摄像头被其他程序占用或无法读取，请关闭占用程序后重试。';
    case 'OverconstrainedError':
      return '当前摄像头不支持所需分辨率，请更换设备后重试。';
    default:
      return '摄像头启动失败，请检查设备连接、浏览器权限及页面访问方式后重试。';
  }
}

/**
 * 本地电脑摄像头人脸采集。
 * 采集结果转换为 JPEG File，由调用方传给 uploadCardFace，
 * 从而完全复用人脸照片库的保存、压缩、自动审核、自动驳回与人工审核流程。
 */
export default function FaceCaptureModal({
  open,
  personName,
  personNo,
  uploading = false,
  onCancel,
  onCapture,
}: FaceCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startTokenRef = useRef(0);

  const [starting, setStarting] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const busy = uploading || submitting;

  const stopCamera = useCallback(() => {
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    const token = ++startTokenRef.current;
    setError(null);
    setReady(false);
    setCapturedUrl(null);
    setCapturedFile(null);
    stopCamera();

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('当前页面无法调用摄像头：请使用 HTTPS 或 localhost 打开，并使用支持摄像头 API 的浏览器。');
      return;
    }

    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (token !== startTokenRef.current || !open) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((track) => track.stop());
        setError('采集窗口尚未就绪，请重试。');
        return;
      }

      streamRef.current = stream;
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      try {
        await video.play();
      } catch {
        // 已设置 muted / playsInline，部分浏览器仍会拒绝自动播放；画面可由后续用户操作恢复。
      }
      if (token === startTokenRef.current) setReady(true);
    } catch (cause) {
      if (token === startTokenRef.current) setError(cameraErrorMessage(cause));
    } finally {
      if (token === startTokenRef.current) setStarting(false);
    }
  }, [open, stopCamera]);

  useEffect(() => {
    if (!open) {
      startTokenRef.current += 1;
      stopCamera();
      setStarting(false);
      setReady(false);
      setError(null);
      setCapturedUrl(null);
      setCapturedFile(null);
      return undefined;
    }

    void startCamera();
    return () => {
      startTokenRef.current += 1;
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  const capture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !ready || video.videoWidth < 200 || video.videoHeight < 200) {
      setError('摄像头画面尚未就绪，请稍后或点击“重启摄像头”重试。');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = CAPTURE_WIDTH;
    canvas.height = CAPTURE_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) {
      setError('当前浏览器不支持照片采集，请使用较新版本的 Chrome 或 Edge。');
      return;
    }

    // 居中裁剪为 4:3，并水平镜像，使保存的照片与预览方向一致。
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    const targetRatio = CAPTURE_WIDTH / CAPTURE_HEIGHT;
    let sx = 0;
    let sy = 0;
    let sw = sourceWidth;
    let sh = sourceHeight;
    if (sourceWidth / sourceHeight > targetRatio) {
      sw = sourceHeight * targetRatio;
      sx = (sourceWidth - sw) / 2;
    } else {
      sh = sourceWidth / targetRatio;
      sy = (sourceHeight - sh) / 2;
    }

    context.save();
    context.translate(CAPTURE_WIDTH, 0);
    context.scale(-1, 1);
    context.drawImage(video, sx, sy, sw, sh, 0, 0, CAPTURE_WIDTH, CAPTURE_HEIGHT);
    context.restore();

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob) {
      setError('照片生成失败，请重新拍摄。');
      return;
    }
    if (blob.size > MAX_SOURCE_BYTES) {
      setError('采集照片超过 5MB，请重新拍摄。');
      return;
    }

    const safeNo = String(personNo ?? '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 40);
    const file = new File(
      [blob],
      `face-camera-${safeNo || 'person'}-${Date.now()}.jpg`,
      { type: 'image/jpeg', lastModified: Date.now() },
    );

    setCapturedUrl(dataUrl);
    setCapturedFile(file);
    setReady(false);
    setError(null);
    stopCamera();
  }, [personNo, ready, stopCamera]);

  const handleUse = async () => {
    if (!capturedFile || busy) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await onCapture(capturedFile);
      if (result === false) setError('照片保存未成功，请重新拍摄或更换照片后重试。');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '照片保存失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (busy) return;
    startTokenRef.current += 1;
    stopCamera();
    setStarting(false);
    setReady(false);
    setError(null);
    setCapturedUrl(null);
    setCapturedFile(null);
    onCancel();
  };

  const titleName = personName ? ` ${personName}` : '';
  const titleNo = personNo ? `（${personNo}）` : '';

  return (
    <Modal
      title={`摄像头人脸采集${titleName}${titleNo}`}
      open={open}
      onCancel={handleClose}
      footer={null}
      width={720}
      maskClosable={false}
      closable={!busy}
      keyboard={!busy}
      destroyOnClose
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <div style={hintStyle}>
          请正对镜头、保持面部完整落在取景框内并避免遮挡。拍照后将按人脸照片库上传逻辑压缩、保存并自动审核；未通过时照片仍会保存并自动驳回、写入原因。
        </div>
        {error ? <Alert type="warning" showIcon message={error} /> : null}

        <div style={containerStyle}>
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            style={{ ...mediaStyle, transform: 'scaleX(-1)', display: capturedUrl ? 'none' : 'block' }}
          />
          {capturedUrl ? (
            <img src={capturedUrl} alt="摄像头采集预览" style={mediaStyle} />
          ) : null}
          {!capturedUrl && ready ? <div style={guideStyle} /> : null}
          {!capturedUrl && starting ? (
            <div style={overlayStyle}>
              <Spin size="large" />
              <span>正在启动摄像头…</span>
            </div>
          ) : null}
          {!capturedUrl && !starting && !ready && !error ? (
            <div style={overlayStyle}>正在等待摄像头画面…</div>
          ) : null}
        </div>

        <Space wrap>
          {capturedUrl ? (
            <>
              <Button icon={<ReloadOutlined />} disabled={busy} onClick={() => void startCamera()}>
                重新拍摄
              </Button>
              <Button
                type="primary"
                icon={<CheckOutlined />}
                loading={busy}
                disabled={busy}
                onClick={() => void handleUse()}
              >
                使用照片并保存
              </Button>
            </>
          ) : (
            <>
              <Button
                type="primary"
                icon={<CameraOutlined />}
                disabled={!ready || busy || starting}
                onClick={() => void capture()}
              >
                拍照
              </Button>
              <Button icon={<ReloadOutlined />} disabled={busy || starting} onClick={() => void startCamera()}>
                重启摄像头
              </Button>
            </>
          )}
          <Button disabled={busy} onClick={handleClose}>
            取消
          </Button>
        </Space>

        <div style={hintStyle}>
          摄像头需浏览器授权，且页面必须通过 HTTPS 或 localhost 访问；采集完成后可在人脸照片库中继续人工通过或驳回。
        </div>
      </Space>
    </Modal>
  );
}

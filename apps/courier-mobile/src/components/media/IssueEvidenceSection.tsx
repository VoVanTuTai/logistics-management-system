import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  CameraView,
  type CameraMode,
  useCameraPermissions,
  useMicrophonePermissions,
} from 'expo-camera';

import { Card } from '../ui/Card';
import { theme } from '../../theme';

export const MAX_ISSUE_PHOTOS = 6;
export const MAX_ISSUE_VIDEOS = 2;
const MAX_VIDEO_DURATION_SEC = 30;

export interface IssueEvidenceItem {
  id: string;
  uri: string;
  type: 'image' | 'video';
  name: string;
  durationSec?: number;
}

interface IssueEvidenceSectionProps {
  attachments: IssueEvidenceItem[];
  onChange: React.Dispatch<React.SetStateAction<IssueEvidenceItem[]>>;
  hint?: string;
  filePrefix?: string;
  onErrorMessage?: (message: string) => void;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function IssueEvidenceSection({
  attachments,
  onChange,
  hint = 'Chụp tối đa 6 ảnh và quay tối đa 2 video minh chứng. Bấm dấu X để xoá từng tệp.',
  filePrefix = 'issue',
  onErrorMessage,
}: IssueEvidenceSectionProps): React.JSX.Element {
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const cameraRef = React.useRef<CameraView | null>(null);
  const recordingTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingDurationRef = React.useRef(0);

  const [cameraVisible, setCameraVisible] = React.useState(false);
  const [cameraMode, setCameraMode] = React.useState<CameraMode>('picture');
  const [cameraReady, setCameraReady] = React.useState(false);
  const [capturing, setCapturing] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const [recordingSec, setRecordingSec] = React.useState(0);
  const [modalNotice, setModalNotice] = React.useState<string | null>(null);

  const photoItems = attachments.filter((item) => item.type === 'image');
  const videoItems = attachments.filter((item) => item.type === 'video');
  const photoCount = photoItems.length;
  const videoCount = videoItems.length;
  const canAddPhoto = photoCount < MAX_ISSUE_PHOTOS;
  const canAddVideo = videoCount < MAX_ISSUE_VIDEOS;

  const stopTimer = React.useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => {
      stopTimer();
    };
  }, [stopTimer]);

  const openCameraForMode = React.useCallback(
    async (mode: CameraMode) => {
      if (mode === 'picture' && !canAddPhoto) {
        Alert.alert(
          'Đã đạt giới hạn ảnh',
          `Chỉ được chụp tối đa ${MAX_ISSUE_PHOTOS} ảnh minh chứng. Hãy xoá bớt nếu muốn chụp lại.`,
        );
        return;
      }

      if (mode === 'video' && !canAddVideo) {
        Alert.alert(
          'Đã đạt giới hạn video',
          `Chỉ được quay tối đa ${MAX_ISSUE_VIDEOS} video minh chứng. Hãy xoá bớt nếu muốn quay lại.`,
        );
        return;
      }

      if (!cameraPermission?.granted) {
        const camRes = await requestCameraPermission();
        if (!camRes.granted) {
          Alert.alert(
            'Cần quyền camera',
            'Vui lòng cấp quyền camera để chụp ảnh hoặc quay video minh chứng.',
          );
          return;
        }
      }

      if (mode === 'video' && Platform.OS !== 'web' && !micPermission?.granted) {
        const micRes = await requestMicPermission();
        if (!micRes.granted) {
          Alert.alert(
            'Cần quyền micro',
            'Vui lòng cấp quyền micro để quay video minh chứng có âm thanh.',
          );
          return;
        }
      }

      setCameraMode(mode);
      setCameraReady(false);
      setModalNotice(null);
      setRecording(false);
      setRecordingSec(0);
      setCameraVisible(true);
    },
    [
      canAddPhoto,
      canAddVideo,
      cameraPermission?.granted,
      micPermission?.granted,
      requestCameraPermission,
      requestMicPermission,
    ],
  );

  const closeCameraModal = React.useCallback(() => {
    if (recording && cameraRef.current) {
      try {
        cameraRef.current.stopRecording();
      } catch {
        // ignore
      }
    }
    stopTimer();
    setRecording(false);
    setRecordingSec(0);
    setModalNotice(null);
    setCameraVisible(false);
  }, [recording, stopTimer]);

  const handleCapturePhoto = React.useCallback(async () => {
    if (!cameraRef.current || capturing) {
      return;
    }

    if (photoCount >= MAX_ISSUE_PHOTOS) {
      setModalNotice(`Đã đủ tối đa ${MAX_ISSUE_PHOTOS} ảnh minh chứng.`);
      return;
    }

    setCapturing(true);
    setModalNotice(null);
    try {
      const picture = await cameraRef.current.takePictureAsync({
        quality: 0.6,
        base64: true,
      });

      const capturedUri = picture?.base64
        ? `data:image/jpeg;base64,${picture.base64}`
        : picture?.uri;

      if (!capturedUri) {
        throw new Error('Không chụp được ảnh minh chứng.');
      }

      const now = Date.now();
      const nextItem: IssueEvidenceItem = {
        id: `img-${now}-${Math.random().toString(36).slice(2, 7)}`,
        uri: capturedUri,
        type: 'image',
        name: `${filePrefix}-photo-${now}.jpg`,
      };

      let reachedLimit = false;
      onChange((current) => {
        const currentPhotos = current.filter((item) => item.type === 'image').length;
        if (currentPhotos >= MAX_ISSUE_PHOTOS) {
          reachedLimit = true;
          return current;
        }
        const nextCount = currentPhotos + 1;
        if (nextCount >= MAX_ISSUE_PHOTOS) {
          reachedLimit = true;
        }
        return [...current, nextItem];
      });

      if (reachedLimit) {
        setModalNotice(`Đã chụp đủ ${MAX_ISSUE_PHOTOS}/${MAX_ISSUE_PHOTOS} ảnh. Bấm Xong để lưu.`);
      } else {
        setModalNotice(
          `Đã lưu ảnh (${photoCount + 1}/${MAX_ISSUE_PHOTOS}). Có thể chụp tiếp hoặc bấm Xong.`,
        );
      }
    } catch (error) {
      const errText =
        error instanceof Error ? error.message : 'Không chụp được ảnh minh chứng.';
      setModalNotice(errText);
      onErrorMessage?.(errText);
    } finally {
      setCapturing(false);
    }
  }, [capturing, filePrefix, onChange, onErrorMessage, photoCount]);

  const handleStartVideoRecording = React.useCallback(async () => {
    if (!cameraRef.current || recording) {
      return;
    }

    if (videoCount >= MAX_ISSUE_VIDEOS) {
      setModalNotice(`Đã đạt tối đa ${MAX_ISSUE_VIDEOS} video minh chứng.`);
      return;
    }

    if (Platform.OS === 'web') {
      setModalNotice('Quay video trực tiếp chỉ hỗ trợ trên ứng dụng Android/iOS.');
      return;
    }

    setModalNotice(null);
    setRecording(true);
    setRecordingSec(0);
    recordingDurationRef.current = 0;

    stopTimer();
    recordingTimerRef.current = setInterval(() => {
      recordingDurationRef.current += 1;
      setRecordingSec(recordingDurationRef.current);
    }, 1000);

    try {
      const video = await cameraRef.current.recordAsync({
        maxDuration: MAX_VIDEO_DURATION_SEC,
      });

      stopTimer();
      setRecording(false);

      if (!video?.uri) {
        setModalNotice('Chưa lưu được video. Vui lòng thử quay lại.');
        return;
      }

      const recordedSec = Math.max(1, recordingDurationRef.current);
      const now = Date.now();
      const nextVideo: IssueEvidenceItem = {
        id: `vid-${now}-${Math.random().toString(36).slice(2, 7)}`,
        uri: video.uri,
        type: 'video',
        name: `${filePrefix}-video-${now}.mp4`,
        durationSec: recordedSec,
      };

      onChange((current) => {
        const currentVideos = current.filter((item) => item.type === 'video').length;
        if (currentVideos >= MAX_ISSUE_VIDEOS) {
          return current;
        }
        return [...current, nextVideo];
      });

      const nextVideoTotal = Math.min(videoCount + 1, MAX_ISSUE_VIDEOS);
      if (nextVideoTotal >= MAX_ISSUE_VIDEOS) {
        setCameraVisible(false);
      } else {
        setModalNotice(
          `Đã lưu video (${nextVideoTotal}/${MAX_ISSUE_VIDEOS}). Có thể quay thêm hoặc bấm Xong.`,
        );
      }
    } catch (error) {
      stopTimer();
      setRecording(false);
      const errText =
        error instanceof Error ? error.message : 'Không quay được video minh chứng.';
      setModalNotice(errText);
      onErrorMessage?.(errText);
    }
  }, [filePrefix, onChange, onErrorMessage, recording, stopTimer, videoCount]);

  const handleStopVideoRecording = React.useCallback(() => {
    if (!cameraRef.current || !recording) {
      return;
    }
    try {
      cameraRef.current.stopRecording();
    } catch {
      stopTimer();
      setRecording(false);
    }
  }, [recording, stopTimer]);

  const removeAttachment = React.useCallback(
    (id: string) => {
      onChange((current) => current.filter((item) => item.id !== id));
    },
    [onChange],
  );

  return (
    <>
      <Card>
        <View style={styles.headerBlock}>
          <View style={styles.titleRow}>
            <Text style={styles.sectionTitle}>Minh chứng hiện trường</Text>
            <View style={styles.counterBadgesRow}>
              <View style={[styles.counterBadge, photoCount >= MAX_ISSUE_PHOTOS && styles.counterBadgeFull]}>
                <Ionicons name="image-outline" size={12} color={photoCount >= MAX_ISSUE_PHOTOS ? '#B45309' : '#1D4ED8'} />
                <Text style={[styles.counterBadgeText, photoCount >= MAX_ISSUE_PHOTOS && styles.counterBadgeTextFull]}>
                  Ảnh {photoCount}/{MAX_ISSUE_PHOTOS}
                </Text>
              </View>
              <View style={[styles.counterBadge, videoCount >= MAX_ISSUE_VIDEOS && styles.counterBadgeFull]}>
                <Ionicons name="videocam-outline" size={12} color={videoCount >= MAX_ISSUE_VIDEOS ? '#B45309' : '#1D4ED8'} />
                <Text style={[styles.counterBadgeText, videoCount >= MAX_ISSUE_VIDEOS && styles.counterBadgeTextFull]}>
                  Video {videoCount}/{MAX_ISSUE_VIDEOS}
                </Text>
              </View>
            </View>
          </View>
          <Text style={styles.sectionHint}>{hint}</Text>
        </View>

        <View style={styles.actionRow}>
          <Pressable
            onPress={() => void openCameraForMode('picture')}
            disabled={!canAddPhoto}
            style={[styles.mediaActionButton, !canAddPhoto && styles.mediaActionButtonDisabled]}
          >
            <Ionicons
              name="camera-outline"
              size={17}
              color={canAddPhoto ? theme.colors.primary : '#94A3B8'}
            />
            <Text
              style={[
                styles.mediaActionText,
                !canAddPhoto && styles.mediaActionTextDisabled,
              ]}
            >
              Chụp ảnh ({photoCount}/{MAX_ISSUE_PHOTOS})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void openCameraForMode('video')}
            disabled={!canAddVideo}
            style={[
              styles.mediaActionButton,
              styles.videoActionButton,
              !canAddVideo && styles.mediaActionButtonDisabled,
            ]}
          >
            <Ionicons
              name="videocam-outline"
              size={17}
              color={canAddVideo ? '#B91C1C' : '#94A3B8'}
            />
            <Text
              style={[
                styles.mediaActionText,
                styles.videoActionText,
                !canAddVideo && styles.mediaActionTextDisabled,
              ]}
            >
              Quay video ({videoCount}/{MAX_ISSUE_VIDEOS})
            </Text>
          </Pressable>
        </View>

        {attachments.length === 0 ? (
          <Text style={styles.emptyEvidenceText}>
            Chưa có ảnh hoặc video minh chứng.
          </Text>
        ) : (
          <View style={styles.attachmentGrid}>
            {photoItems.map((attachment, idx) => (
              <View key={attachment.id} style={styles.attachmentItem}>
                <Image
                  source={{ uri: attachment.uri }}
                  style={styles.attachmentImage}
                />
                <View style={styles.indexTag}>
                  <Text style={styles.indexTagText}>Ảnh {idx + 1}</Text>
                </View>
                <Pressable
                  accessibilityLabel={`Xoá ảnh ${idx + 1}`}
                  hitSlop={6}
                  onPress={() => removeAttachment(attachment.id)}
                  style={styles.removeAttachmentButton}
                >
                  <Ionicons name="close" size={14} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}

            {videoItems.map((attachment, idx) => (
              <View key={attachment.id} style={[styles.attachmentItem, styles.videoAttachmentItem]}>
                <Ionicons name="videocam" size={26} color="#FFFFFF" />
                <Text style={styles.videoTileTitle}>Video {idx + 1}</Text>
                <Text style={styles.videoTileDuration}>
                  {attachment.durationSec ? formatDuration(attachment.durationSec) : 'MP4'}
                </Text>
                <Pressable
                  accessibilityLabel={`Xoá video ${idx + 1}`}
                  hitSlop={6}
                  onPress={() => removeAttachment(attachment.id)}
                  style={styles.removeAttachmentButton}
                >
                  <Ionicons name="close" size={14} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </Card>

      <Modal
        visible={cameraVisible}
        animationType="slide"
        onRequestClose={closeCameraModal}
      >
        <View style={styles.cameraModal}>
          <View style={styles.cameraTopBar}>
            <View style={styles.cameraTopInfo}>
              <Text style={styles.cameraTopTitle}>
                {cameraMode === 'picture'
                  ? `Chụp nhiều ảnh minh chứng (${photoCount}/${MAX_ISSUE_PHOTOS})`
                  : `Quay video minh chứng (${videoCount}/${MAX_ISSUE_VIDEOS})`}
              </Text>
              {recording ? (
                <View style={styles.recordingIndicator}>
                  <View style={styles.recordingDot} />
                  <Text style={styles.recordingTimerText}>
                    Đang quay {formatDuration(recordingSec)} / {formatDuration(MAX_VIDEO_DURATION_SEC)}
                  </Text>
                </View>
              ) : null}
            </View>
            <Pressable onPress={closeCameraModal} style={styles.cameraDoneTopButton}>
              <Text style={styles.cameraDoneTopText}>Xong</Text>
            </Pressable>
          </View>

          {cameraPermission?.granted ? (
            <CameraView
              key={cameraMode}
              ref={cameraRef}
              mode={cameraMode}
              style={styles.cameraPreview}
              facing="back"
              onCameraReady={() => setCameraReady(true)}
            />
          ) : (
            <View style={styles.cameraPermissionBlock}>
              <Text style={styles.cameraPermissionText}>
                Chưa có quyền camera. Vui lòng cấp quyền để tiếp tục.
              </Text>
              <Pressable onPress={requestCameraPermission} style={styles.mediaActionButton}>
                <Text style={styles.mediaActionText}>Cấp quyền</Text>
              </Pressable>
            </View>
          )}

          {modalNotice ? (
            <View style={styles.modalNoticeBar}>
              <Text style={styles.modalNoticeText}>{modalNotice}</Text>
            </View>
          ) : null}

          {cameraMode === 'picture' && photoItems.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.modalThumbStrip}
              contentContainerStyle={styles.modalThumbStripContent}
            >
              {photoItems.map((item, idx) => (
                <View key={item.id} style={styles.modalThumbItem}>
                  <Image source={{ uri: item.uri }} style={styles.attachmentImage} />
                  <View style={styles.modalThumbBadge}>
                    <Text style={styles.modalThumbBadgeText}>{idx + 1}</Text>
                  </View>
                  <Pressable
                    hitSlop={6}
                    onPress={() => removeAttachment(item.id)}
                    style={styles.modalThumbRemove}
                  >
                    <Ionicons name="close" size={12} color="#FFFFFF" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}

          <View style={styles.cameraFooter}>
            <Pressable
              onPress={closeCameraModal}
              style={[styles.cameraActionButton, styles.cameraCancelButton]}
            >
              <Text style={styles.cameraActionText}>
                Xong ({cameraMode === 'picture' ? `${photoCount}/${MAX_ISSUE_PHOTOS}` : `${videoCount}/${MAX_ISSUE_VIDEOS}`})
              </Text>
            </Pressable>

            {cameraMode === 'picture' ? (
              <Pressable
                onPress={() => void handleCapturePhoto()}
                disabled={capturing || !cameraPermission?.granted || !canAddPhoto}
                style={[
                  styles.cameraActionButton,
                  styles.cameraCaptureButton,
                  (!canAddPhoto || capturing) && styles.cameraButtonDisabled,
                ]}
              >
                {capturing ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="camera" size={18} color="#FFFFFF" />
                    <Text style={styles.cameraActionText}>
                      {canAddPhoto ? 'Chụp ảnh' : 'Đủ 6 ảnh'}
                    </Text>
                  </>
                )}
              </Pressable>
            ) : recording ? (
              <Pressable
                onPress={handleStopVideoRecording}
                style={[styles.cameraActionButton, styles.cameraStopButton]}
              >
                <Ionicons name="stop-circle" size={18} color="#FFFFFF" />
                <Text style={styles.cameraActionText}>
                  Dừng ({formatDuration(recordingSec)})
                </Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={() => void handleStartVideoRecording()}
                disabled={!cameraPermission?.granted || !cameraReady || !canAddVideo}
                style={[
                  styles.cameraActionButton,
                  styles.cameraRecordButton,
                  (!canAddVideo || !cameraReady) && styles.cameraButtonDisabled,
                ]}
              >
                <Ionicons name="radio-button-on" size={18} color="#FFFFFF" />
                <Text style={styles.cameraActionText}>
                  {canAddVideo ? 'Quay video' : 'Đủ 2 video'}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    marginBottom: theme.spacing.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: theme.spacing.xs,
  },
  sectionTitle: {
    ...theme.typography.subtitle.lg,
    color: theme.colors.textPrimary,
  },
  sectionHint: {
    ...theme.typography.caption.md,
    color: theme.colors.textMuted,
  },
  counterBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  counterBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  counterBadgeFull: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
  },
  counterBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  counterBadgeTextFull: {
    color: '#B45309',
  },
  actionRow: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
  mediaActionButton: {
    flex: 1,
    minHeight: 40,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    backgroundColor: '#EFF6FF',
    paddingHorizontal: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  videoActionButton: {
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
  },
  mediaActionButtonDisabled: {
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  mediaActionText: {
    ...theme.typography.caption.md,
    color: theme.colors.primary,
    fontWeight: '700',
  },
  videoActionText: {
    color: '#B91C1C',
  },
  mediaActionTextDisabled: {
    color: '#94A3B8',
  },
  emptyEvidenceText: {
    ...theme.typography.caption.md,
    color: theme.colors.textMuted,
  },
  attachmentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  attachmentItem: {
    width: 92,
    height: 92,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    position: 'relative',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  videoAttachmentItem: {
    backgroundColor: '#0F172A',
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    gap: 2,
  },
  videoTileTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  videoTileDuration: {
    fontSize: 10,
    fontWeight: '600',
    color: '#93C5FD',
  },
  attachmentImage: {
    width: '100%',
    height: '100%',
  },
  indexTag: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  indexTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  removeAttachmentButton: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  cameraModal: {
    flex: 1,
    backgroundColor: '#020617',
  },
  cameraTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Platform.OS === 'ios' ? 54 : 18,
    paddingBottom: 12,
    paddingHorizontal: 16,
    backgroundColor: '#0F172A',
    gap: 10,
  },
  cameraTopInfo: {
    flex: 1,
    gap: 4,
  },
  cameraTopTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  recordingIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  recordingTimerText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '700',
  },
  cameraDoneTopButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
  },
  cameraDoneTopText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  cameraPreview: {
    flex: 1,
  },
  cameraPermissionBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  cameraPermissionText: {
    ...theme.typography.body.md,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  modalNoticeBar: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  modalNoticeText: {
    color: '#E2E8F0',
    fontSize: 12,
    textAlign: 'center',
    fontWeight: '600',
  },
  modalThumbStrip: {
    maxHeight: 84,
    backgroundColor: '#0F172A',
  },
  modalThumbStripContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    alignItems: 'center',
  },
  modalThumbItem: {
    width: 60,
    height: 60,
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  modalThumbBadge: {
    position: 'absolute',
    left: 3,
    bottom: 3,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderRadius: 4,
    paddingHorizontal: 4,
  },
  modalThumbBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  modalThumbRemove: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
  },
  cameraFooter: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    padding: theme.spacing.lg,
    backgroundColor: '#020617',
  },
  cameraActionButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: theme.radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  cameraCancelButton: {
    backgroundColor: '#334155',
  },
  cameraCaptureButton: {
    backgroundColor: theme.colors.primary,
  },
  cameraRecordButton: {
    backgroundColor: '#DC2626',
  },
  cameraStopButton: {
    backgroundColor: '#B91C1C',
    borderWidth: 2,
    borderColor: '#FCA5A5',
  },
  cameraButtonDisabled: {
    opacity: 0.5,
  },
  cameraActionText: {
    ...theme.typography.body.md,
    color: '#FFFFFF',
    fontWeight: '700',
  },
});

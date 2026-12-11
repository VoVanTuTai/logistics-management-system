import { courierApiClient } from '../../services/api/client';
import { courierEndpoints } from '../../services/api/endpoints';
import {
  isLocalMediaUri,
  uploadCourierMedia,
} from '../media/courier-media-upload.api';
import type {
  IssueAttachmentPayload,
  NdrCaseDto,
  ShipmentExceptionPayload,
} from './delivery.types';

export async function reportShipmentException(
  accessToken: string,
  payload: ShipmentExceptionPayload,
): Promise<NdrCaseDto> {
  const attachments = await resolveIssueAttachments(
    accessToken,
    payload.shipmentCode,
    payload.attachments,
  );

  return courierApiClient.request<NdrCaseDto>(courierEndpoints.delivery.exception, {
    method: 'POST',
    accessToken,
    body: {
      ...payload,
      attachments,
    },
  });
}

export async function resolveIssueAttachments(
  accessToken: string,
  shipmentCode: string,
  attachments?: IssueAttachmentPayload[],
): Promise<IssueAttachmentPayload[] | undefined> {
  if (!attachments?.length) {
    return attachments;
  }

  return Promise.all(
    attachments.map((attachment, index) =>
      resolveAttachment(accessToken, shipmentCode, attachment, index),
    ),
  );
}

async function resolveAttachment(
  accessToken: string,
  shipmentCode: string,
  attachment: IssueAttachmentPayload,
  index: number,
): Promise<IssueAttachmentPayload> {
  const targetUri = attachment.uri || attachment.url;
  if (!targetUri || !isLocalMediaUri(targetUri)) {
    return attachment;
  }

  const isVideo =
    attachment.type === 'video' ||
    /\.(mp4|mov|m4v|webm|3gp)$/i.test(attachment.name || targetUri);
  const ext = isVideo ? 'mp4' : 'jpg';
  const publicUrl = await uploadCourierMedia({
    accessToken,
    uri: targetUri,
    filename:
      attachment.name ||
      `${shipmentCode.replace(/[^a-zA-Z0-9_-]/g, '') || 'shipment'}-issue-${index + 1}.${ext}`,
    contentType: isVideo ? 'video/mp4' : undefined,
  });

  return {
    ...attachment,
    type: isVideo ? 'video' : attachment.type || 'image',
    uri: null,
    url: publicUrl,
  };
}

import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IAuditLog extends Document {
  buildingId: Types.ObjectId;
  wardenId: Types.ObjectId;
  wardenName: string;
  action: string;
  summary: string;
  beforeState: unknown;
  afterState: unknown;
  undoPayload: Record<string, unknown>;
  undone: boolean;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true, index: true },
    wardenId: { type: Schema.Types.ObjectId, ref: 'Warden', required: true },
    wardenName: { type: String, required: true },
    action: { type: String, required: true },
    summary: { type: String, required: true },
    beforeState: { type: Schema.Types.Mixed, default: null },
    afterState: { type: Schema.Types.Mixed, default: null },
    undoPayload: { type: Schema.Types.Mixed, required: true },
    undone: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const AuditLog =
  (mongoose.models.AuditLog as mongoose.Model<IAuditLog> | undefined) ||
  mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);

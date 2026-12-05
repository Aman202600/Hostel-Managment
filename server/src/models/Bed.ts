import mongoose, { Schema, Document, Types } from 'mongoose';

export type BedStatus = 'FREE' | 'PERMANENT' | 'DAILY';

export interface IBed extends Document {
  buildingId: Types.ObjectId;
  floorId: Types.ObjectId;
  roomId: Types.ObjectId;
  number: number;
  status: BedStatus;
  residentName?: string | null;
  payDay?: number | null;
  dueDate?: Date | null;
  paid: boolean;
  guestName?: string | null;
  checkOutDate?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const BedSchema = new Schema<IBed>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true, index: true },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor', required: true, index: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', required: true, index: true },
    number: { type: Number, required: true, min: 1, max: 30 },
    status: { type: String, enum: ['FREE', 'PERMANENT', 'DAILY'], default: 'FREE', required: true },
    residentName: { type: String, default: null, trim: true },
    payDay: { type: Number, min: 1, max: 28, default: null },
    dueDate: { type: Date, default: null },
    paid: { type: Boolean, default: false },
    guestName: { type: String, default: null, trim: true },
    checkOutDate: { type: Date, default: null },
  },
  { timestamps: true }
);

BedSchema.index({ roomId: 1, number: 1 }, { unique: true });

export const Bed =
  (mongoose.models.Bed as mongoose.Model<IBed> | undefined) ||
  mongoose.model<IBed>('Bed', BedSchema);

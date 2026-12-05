import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IRoom extends Document {
  buildingId: Types.ObjectId;
  floorId: Types.ObjectId;
  name: string;
  order: number;
  bedCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const RoomSchema = new Schema<IRoom>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true, index: true },
    floorId: { type: Schema.Types.ObjectId, ref: 'Floor', required: true, index: true },
    name: { type: String, required: true, trim: true },
    order: { type: Number, required: true },
    bedCount: { type: Number, required: true, min: 1, max: 30 },
  },
  { timestamps: true }
);

export const Room =
  (mongoose.models.Room as mongoose.Model<IRoom> | undefined) ||
  mongoose.model<IRoom>('Room', RoomSchema);

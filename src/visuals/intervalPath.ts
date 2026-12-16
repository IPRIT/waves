/** Trace the top boundary chronologically and the bottom in reverse.
 * Each time and ordinate must travel together, including at the seam. */
export function intervalPath<T>(rows:readonly T[],x:(i:number)=>number,y:(v:number)=>number,
  upper:(row:T)=>number,lower:(row:T)=>number) {
  if(!rows.length)return '';
  const coordinates=(i:number,val:number)=>x(i).toFixed(1)+','+y(val).toFixed(1);
  const pts=rows.map((row,i)=>(i?'L':'M')+coordinates(i,upper(row)));
  for(let i=rows.length-1;i>=0;i--)pts.push('L'+coordinates(i,lower(rows[i])));
  return pts.join(' ')+' Z';
}

import {describe,expect,it} from 'vitest';
import {intervalPath} from '../../visuals/intervalPath';

describe('Forecast fan',()=>{
  it('pairs each lower bound with its own hour when closing the band',()=>{
    const rows=[{lo:.2,hi:1.6},{lo:.4,hi:1.3},{lo:.17,hi:.9}];
    const d=intervalPath(rows,i=>10+i*20,h=>100-10*h,r=>r.hi,r=>r.lo);
    expect(d).toBe('M10.0,84.0 L30.0,87.0 L50.0,91.0 L50.0,98.3 L30.0,96.0 L10.0,98.0 Z');
    expect(intervalPath([],Number,Number,Number,Number)).toBe('');
  });
});
